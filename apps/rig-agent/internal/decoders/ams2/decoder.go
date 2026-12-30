// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package ams2

import (
	"fmt"
	"sync"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/common"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

const (
	// SharedMemoryName is the Project CARS 2 / AMS2 shared memory file mapping name.
	SharedMemoryName = `$pcars2$`

	// MinSharedMemorySize covers mVersion..mGear in the AMS2/pCars2 SharedMemory struct.
	MinSharedMemorySize = 6880
	// MinUDPTelemetrySize covers header..sGearNumGears in UDP 5606 eCarPhysics packet.
	MinUDPTelemetrySize = 46

	participantOffset = 28
	participantStride = 100
	maxParticipants   = 64
	readBufSize       = 8192
)

// Decoder reads AMS2 ($pcars2$) shared memory snapshots.
type Decoder struct {
	mem shm.MemorySource
	mu  sync.Mutex
	buf []byte
}

// NewDecoder constructs an AMS2 telemetry decoder backed by mem.
func NewDecoder(mem shm.MemorySource) *Decoder {
	return &Decoder{
		mem: mem,
		buf: make([]byte, readBufSize),
	}
}

func (d *Decoder) SimID() protocol.SimID { return protocol.SimAMS2 }
func (d *Decoder) Experimental() bool    { return false }
func (d *Decoder) OfflineCapable() bool  { return true }

// Decode reads $pcars2$ shared memory and returns a normalized TelemetryFrame.
func (d *Decoder) Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	n, err := shm.ReadWithFallback(d.mem, SharedMemoryName, d.buf)
	if err != nil {
		return nil, fmt.Errorf("read ams2 shm: %w", err)
	}
	return DecodeSharedMemory(d.buf[:n], rigID, nowMs)
}

// DecodeSharedMemory decodes a raw $pcars2$ shared memory buffer safely.
func DecodeSharedMemory(b []byte, rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	if len(b) < MinSharedMemorySize {
		return nil, fmt.Errorf("ams2 shm buffer too short: got %d, need at least %d", len(b), MinSharedMemorySize)
	}
	version, _ := common.ReadU32(b, 0)
	if version == 0 {
		return nil, fmt.Errorf("ams2 invalid shared memory version 0")
	}
	viewedIdx, _ := common.ReadI32(b, 20)
	numParticipants, _ := common.ReadI32(b, 24)

	var worldX, worldZ, lapDist float64
	var lapsCompleted, sector int
	if viewedIdx >= 0 && viewedIdx < maxParticipants && (numParticipants == 0 || viewedIdx < numParticipants) {
		p := participantOffset + int(viewedIdx)*participantStride
		if wx, ok := common.ReadF32(b, p+68); ok {
			worldX = common.FiniteOrZero(float64(wx))
		}
		if wz, ok := common.ReadF32(b, p+76); ok {
			worldZ = common.FiniteOrZero(float64(wz))
		}
		if dist, ok := common.ReadF32(b, p+80); ok {
			lapDist = common.FiniteOrZero(float64(dist))
		}
		if lc, ok := common.ReadU32(b, p+88); ok {
			lapsCompleted = int(lc)
		}
		if sec, ok := common.ReadI32(b, p+96); ok && sec > 0 {
			sector = int(sec)
		}
	}

	carName := common.ReadASCIIZ(b, 6444, 64)
	trackLoc := common.ReadASCIIZ(b, 6576, 64)
	trackLength, _ := common.ReadF32(b, 6704)
	lapInvalid, _ := common.ReadU8(b, 6712)
	bestSec, _ := common.ReadF32(b, 6716)
	lastSec, _ := common.ReadF32(b, 6720)
	curSec, _ := common.ReadF32(b, 6724)
	pitMode, _ := common.ReadU32(b, 6808)
	speedMS, _ := common.ReadF32(b, 6848)
	rpm, _ := common.ReadF32(b, 6852)
	brake, _ := common.ReadF32(b, 6860)
	throttle, _ := common.ReadF32(b, 6864)
	steer, _ := common.ReadF32(b, 6872)
	gear, _ := common.ReadI32(b, 6876)

	spline := 0.0
	if common.IsFinite(float64(trackLength)) && trackLength > 0 {
		spline = common.Clamp01(lapDist / float64(trackLength))
	}
	curMs := common.FiniteOrZero(float64(curSec) * 1000)
	if curMs < 0 {
		curMs = 0
	}
	rpmVal := common.FiniteOrZero(float64(rpm))
	if rpmVal < 0 {
		rpmVal = 0
	}

	frame := &protocol.TelemetryFrame{
		RigID:               rigID,
		Sim:                 protocol.SimAMS2,
		TimestampMs:         nowMs,
		TrackSlug:           common.Slugify(trackLoc),
		CarSlug:             common.Slugify(carName),
		SpeedKmh:            common.FiniteOrZero(float64(speedMS) * 3.6),
		RPM:                 rpmVal,
		Gear:                int(gear),
		Throttle:            common.Clamp01(float64(throttle)),
		Brake:               common.Clamp01(float64(brake)),
		Steer:               common.ClampNeg1Pos1(float64(steer)),
		LapNumber:           lapsCompleted,
		CurrentLapMs:        curMs,
		SectorIndex:         sector,
		NormalizedSplinePos: spline,
		WorldX:              worldX,
		WorldZ:              worldZ,
		IsValidLap:          lapInvalid == 0,
		InPit:               pitMode != 0,
		Flags:               []string{},
	}
	if common.IsFinite(float64(lastSec)) && lastSec > 0 {
		v := float64(lastSec) * 1000
		frame.LastLapMs = &v
	}
	if common.IsFinite(float64(bestSec)) && bestSec > 0 {
		v := float64(bestSec) * 1000
		frame.BestLapMs = &v
	}
	return frame, nil
}

// DecodeUDPPacket decodes a Project CARS 2 / AMS2 UDP port 5606 eCarPhysics telemetry packet.
func DecodeUDPPacket(pkt []byte, rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	if len(pkt) < MinUDPTelemetrySize {
		return nil, fmt.Errorf("ams2 udp packet too short: got %d, need at least %d", len(pkt), MinUDPTelemetrySize)
	}
	packetType := pkt[10]
	if packetType != 0 {
		return nil, fmt.Errorf("ams2 unsupported udp packet type %d", packetType)
	}
	brake := float64(pkt[29]) / 255.0
	throttle := float64(pkt[30]) / 255.0
	speedMS, _ := common.ReadF32(pkt, 36)
	rpm, _ := common.ReadU16(pkt, 40)
	steer := float64(int8(pkt[44])) / 127.0
	gearNib := pkt[45] & 0x0F
	gear := int(gearNib)
	if gearNib == 0x0F {
		gear = -1
	}

	return &protocol.TelemetryFrame{
		RigID:       rigID,
		Sim:         protocol.SimAMS2,
		TimestampMs: nowMs,
		TrackSlug:   "unknown",
		CarSlug:     "unknown",
		SpeedKmh:    common.FiniteOrZero(float64(speedMS) * 3.6),
		RPM:         float64(rpm),
		Gear:        gear,
		Throttle:    common.Clamp01(throttle),
		Brake:       common.Clamp01(brake),
		Steer:       common.ClampNeg1Pos1(steer),
		IsValidLap:  true,
		Flags:       []string{"udp"},
	}, nil
}
