// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package acevo

import (
	"errors"
	"fmt"
	"sync"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/common"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

const (
	// PhysicsMapName is the experimental AC EVO physics shared memory mapping name.
	PhysicsMapName = `Local\acevo_pmf_physics`
	// GraphicsMapName is the experimental AC EVO graphics shared memory mapping name.
	GraphicsMapName = `Local\acevo_pmf_graphics`
	// StaticMapName is the experimental AC EVO static shared memory mapping name.
	StaticMapName = `Local\acevo_pmf_static`

	// ExpectedMagic identifies the guarded experimental AC EVO layout header ("ACEV").
	ExpectedMagic uint32 = 0x41434556
	// ExpectedSchemaVersion identifies the supported experimental AC EVO layout revision.
	ExpectedSchemaVersion uint32 = 1

	// MinPhysicsSize is the minimum valid length for acevo_pmf_physics.
	MinPhysicsSize = 48
	// MinGraphicsSize is the minimum valid length for acevo_pmf_graphics.
	MinGraphicsSize = 60
	// MinStaticSize is the minimum valid length for acevo_pmf_static.
	MinStaticSize = 144

	maxMapBufSize = 4096
)

// ErrSchemaMismatch indicates an Early Access layout update changed header magic, version, or size,
// or produced non-finite values.
var ErrSchemaMismatch = errors.New("ac-evo experimental shm schema mismatch")

// Decoder reads experimental Assetto Corsa EVO shared memory with strict schema guards.
type Decoder struct {
	mem  shm.MemorySource
	mu   sync.Mutex
	pBuf []byte
	gBuf []byte
	sBuf []byte
}

// NewDecoder constructs an experimental AC EVO decoder backed by mem.
func NewDecoder(mem shm.MemorySource) *Decoder {
	return &Decoder{
		mem:  mem,
		pBuf: make([]byte, maxMapBufSize),
		gBuf: make([]byte, maxMapBufSize),
		sBuf: make([]byte, maxMapBufSize),
	}
}

func (d *Decoder) SimID() protocol.SimID { return protocol.SimACEvo }
func (d *Decoder) Experimental() bool    { return true }
func (d *Decoder) OfflineCapable() bool  { return true }

func validateHeader(label string, b []byte, minSize int) error {
	if len(b) < minSize {
		return fmt.Errorf("%w: %s length %d < min %d", ErrSchemaMismatch, label, len(b), minSize)
	}
	magic, ok := common.ReadU32(b, 0)
	if !ok || magic != ExpectedMagic {
		return fmt.Errorf("%w: %s magic 0x%08x != 0x%08x", ErrSchemaMismatch, label, magic, ExpectedMagic)
	}
	ver, ok := common.ReadU32(b, 4)
	if !ok || ver != ExpectedSchemaVersion {
		return fmt.Errorf("%w: %s version %d != %d", ErrSchemaMismatch, label, ver, ExpectedSchemaVersion)
	}
	return nil
}

// Decode validates header magic/version/size on all three AC EVO SHM buffers and decodes a TelemetryFrame.
func (d *Decoder) Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	pn, err := shm.ReadWithFallback(d.mem, PhysicsMapName, d.pBuf)
	if err != nil {
		return nil, fmt.Errorf("read ac-evo physics: %w", err)
	}
	gn, err := shm.ReadWithFallback(d.mem, GraphicsMapName, d.gBuf)
	if err != nil {
		return nil, fmt.Errorf("read ac-evo graphics: %w", err)
	}
	sn, err := shm.ReadWithFallback(d.mem, StaticMapName, d.sBuf)
	if err != nil {
		return nil, fmt.Errorf("read ac-evo static: %w", err)
	}

	p := d.pBuf[:pn]
	g := d.gBuf[:gn]
	s := d.sBuf[:sn]

	if err := validateHeader("physics", p, MinPhysicsSize); err != nil {
		return nil, err
	}
	if err := validateHeader("graphics", g, MinGraphicsSize); err != nil {
		return nil, err
	}
	if err := validateHeader("static", s, MinStaticSize); err != nil {
		return nil, err
	}

	gas, _ := common.ReadF32(p, 12)
	brake, _ := common.ReadF32(p, 16)
	rawGear, _ := common.ReadI32(p, 20)
	rpms, _ := common.ReadI32(p, 24)
	steer, _ := common.ReadF32(p, 28)
	speed, _ := common.ReadF32(p, 32)

	if !common.IsFinite(float64(gas)) || !common.IsFinite(float64(brake)) || !common.IsFinite(float64(steer)) || !common.IsFinite(float64(speed)) {
		return nil, fmt.Errorf("%w: non-finite physics value", ErrSchemaMismatch)
	}

	laps, _ := common.ReadI32(g, 16)
	curMs, _ := common.ReadI32(g, 20)
	lastMs, _ := common.ReadI32(g, 24)
	bestMs, _ := common.ReadI32(g, 28)
	spline, _ := common.ReadF32(g, 32)
	sector, _ := common.ReadI32(g, 36)
	inPit, _ := common.ReadI32(g, 40)
	flag, _ := common.ReadI32(g, 44)
	wx, _ := common.ReadF32(g, 48)
	wz, _ := common.ReadF32(g, 52)
	penalty, _ := common.ReadF32(g, 56)

	if !common.IsFinite(float64(spline)) || !common.IsFinite(float64(wx)) || !common.IsFinite(float64(wz)) || !common.IsFinite(float64(penalty)) {
		return nil, fmt.Errorf("%w: non-finite graphics value", ErrSchemaMismatch)
	}

	carModel := common.ReadUTF16Z(s, 8, 66)
	track := common.ReadUTF16Z(s, 74, 66)

	if laps < 0 {
		laps = 0
	}
	if curMs < 0 {
		curMs = 0
	}
	if sector < 0 {
		sector = 0
	}
	if rpms < 0 {
		rpms = 0
	}

	flags := []string{"experimental"}
	if flag == 2 {
		flags = append(flags, "yellow")
	} else if flag == 3 {
		flags = append(flags, "black")
	}

	frame := &protocol.TelemetryFrame{
		RigID:               rigID,
		Sim:                 protocol.SimACEvo,
		TimestampMs:         nowMs,
		TrackSlug:           common.Slugify(track),
		CarSlug:             common.Slugify(carModel),
		SpeedKmh:            float64(speed),
		RPM:                 float64(rpms),
		Gear:                int(rawGear) - 1,
		Throttle:            common.Clamp01(float64(gas)),
		Brake:               common.Clamp01(float64(brake)),
		Steer:               common.ClampNeg1Pos1(float64(steer)),
		LapNumber:           int(laps),
		CurrentLapMs:        float64(curMs),
		SectorIndex:         int(sector),
		NormalizedSplinePos: common.Clamp01(float64(spline)),
		WorldX:              float64(wx),
		WorldZ:              float64(wz),
		IsValidLap:          penalty <= 0 && flag != 3,
		InPit:               inPit != 0,
		Flags:               flags,
	}
	if lastMs > 0 {
		v := float64(lastMs)
		frame.LastLapMs = &v
	}
	if bestMs > 0 {
		v := float64(bestMs)
		frame.BestLapMs = &v
	}
	return frame, nil
}
