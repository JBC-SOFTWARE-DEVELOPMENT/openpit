// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package ac

import (
	"fmt"
	"sync"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/common"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

const (
	// PhysicsMapName is the Assetto Corsa physics shared memory mapping name.
	PhysicsMapName = `acpmf_physics`
	// GraphicsMapName is the Assetto Corsa graphics shared memory mapping name.
	GraphicsMapName = `acpmf_graphics`
	// StaticMapName is the Assetto Corsa static shared memory mapping name.
	StaticMapName = `acpmf_static`

	// MinPhysicsSize covers packetId..abs in SPageFilePhysics (#pragma pack(4)).
	MinPhysicsSize = 256
	// MinGraphicsSize covers packetId..flag in SPageFileGraphic (#pragma pack(4)).
	MinGraphicsSize = 272
	// MinStaticSize covers smVersion..aidAutoBlip in SPageFileStatic (#pragma pack(4)).
	MinStaticSize = 496

	maxMapBufSize = 4096
)

// Physics holds decoded AC SPageFilePhysics fields.
type Physics struct {
	PacketID         int32
	Gas              float64
	Brake            float64
	Gear             int
	RPM              float64
	SteerAngle       float64
	SpeedKmh         float64
	TC               float64
	NumberOfTyresOut int32
	ABS              float64
}

// Graphics holds decoded AC SPageFileGraphic fields.
type Graphics struct {
	PacketID              int32
	Status                int32
	CompletedLaps         int
	CurrentLapMs          float64
	LastLapMs             float64
	BestLapMs             float64
	IsInPit               bool
	CurrentSectorIndex    int
	NormalizedCarPosition float64
	WorldX                float64
	WorldY                float64
	WorldZ                float64
	PenaltyTime           float64
	Flag                  int32
}

// Static holds decoded AC SPageFileStatic fields.
type Static struct {
	CarModel     string
	Track        string
	PlayerName   string
	SectorCount  int
	AidStability float64
	AidAutoCltch bool
	AidAutoBlip  bool
}

// DecodePhysics decodes a little-endian AC SPageFilePhysics buffer safely.
func DecodePhysics(b []byte) (Physics, error) {
	if len(b) < 32 {
		return Physics{}, fmt.Errorf("ac physics buffer too short: got %d bytes, need at least 32", len(b))
	}
	pktID, _ := common.ReadI32(b, 0)
	gas, _ := common.ReadF32(b, 4)
	brake, _ := common.ReadF32(b, 8)
	rawGear, _ := common.ReadI32(b, 16)
	rpms, _ := common.ReadI32(b, 20)
	steer, _ := common.ReadF32(b, 24)
	speed, _ := common.ReadF32(b, 28)

	out := Physics{
		PacketID:   pktID,
		Gas:        common.Clamp01(float64(gas)),
		Brake:      common.Clamp01(float64(brake)),
		Gear:       int(rawGear) - 1, // AC encodes 0=R, 1=N, 2=1st...
		RPM:        common.FiniteOrZero(float64(rpms)),
		SteerAngle: common.ClampNeg1Pos1(float64(steer)),
		SpeedKmh:   common.FiniteOrZero(float64(speed)),
	}
	if out.RPM < 0 {
		out.RPM = 0
	}
	if tc, ok := common.ReadF32(b, 204); ok {
		out.TC = common.FiniteOrZero(float64(tc))
	}
	if tyresOut, ok := common.ReadI32(b, 244); ok {
		out.NumberOfTyresOut = tyresOut
	}
	if absVal, ok := common.ReadF32(b, 252); ok {
		out.ABS = common.FiniteOrZero(float64(absVal))
	}
	return out, nil
}

// DecodeGraphics decodes a little-endian AC SPageFileGraphic buffer safely.
func DecodeGraphics(b []byte) (Graphics, error) {
	if len(b) < MinGraphicsSize {
		return Graphics{}, fmt.Errorf("ac graphics buffer too short: got %d bytes, need at least %d", len(b), MinGraphicsSize)
	}
	pktID, _ := common.ReadI32(b, 0)
	status, _ := common.ReadI32(b, 4)
	completedLaps, _ := common.ReadI32(b, 132)
	curMs, _ := common.ReadI32(b, 140)
	lastMs, _ := common.ReadI32(b, 144)
	bestMs, _ := common.ReadI32(b, 148)
	inPit, _ := common.ReadI32(b, 160)
	sector, _ := common.ReadI32(b, 164)
	spline, _ := common.ReadF32(b, 248)
	wx, _ := common.ReadF32(b, 252)
	wy, _ := common.ReadF32(b, 256)
	wz, _ := common.ReadF32(b, 260)
	penalty, _ := common.ReadF32(b, 264)
	flag, _ := common.ReadI32(b, 268)

	if completedLaps < 0 {
		completedLaps = 0
	}
	if curMs < 0 {
		curMs = 0
	}
	if sector < 0 {
		sector = 0
	}

	return Graphics{
		PacketID:              pktID,
		Status:                status,
		CompletedLaps:         int(completedLaps),
		CurrentLapMs:          float64(curMs),
		LastLapMs:             float64(lastMs),
		BestLapMs:             float64(bestMs),
		IsInPit:               inPit != 0,
		CurrentSectorIndex:    int(sector),
		NormalizedCarPosition: common.Clamp01(float64(spline)),
		WorldX:                common.FiniteOrZero(float64(wx)),
		WorldY:                common.FiniteOrZero(float64(wy)),
		WorldZ:                common.FiniteOrZero(float64(wz)),
		PenaltyTime:           common.FiniteOrZero(float64(penalty)),
		Flag:                  flag,
	}, nil
}

// DecodeStatic decodes a little-endian AC SPageFileStatic buffer safely.
func DecodeStatic(b []byte) (Static, error) {
	if len(b) < 200 {
		return Static{}, fmt.Errorf("ac static buffer too short: got %d bytes, need at least 200", len(b))
	}
	out := Static{
		CarModel:   common.ReadUTF16Z(b, 68, 66),
		Track:      common.ReadUTF16Z(b, 134, 66),
		PlayerName: common.ReadUTF16Z(b, 200, 66),
	}
	if sectors, ok := common.ReadI32(b, 400); ok && sectors > 0 {
		out.SectorCount = int(sectors)
	}
	if stab, ok := common.ReadF32(b, 484); ok {
		out.AidStability = common.FiniteOrZero(float64(stab))
	}
	if clutch, ok := common.ReadI32(b, 488); ok {
		out.AidAutoCltch = clutch != 0
	}
	if blip, ok := common.ReadI32(b, 492); ok {
		out.AidAutoBlip = blip != 0
	}
	return out, nil
}

// Decoder reads Assetto Corsa shared memory snapshots and emits TelemetryFrame values.
type Decoder struct {
	mem  shm.MemorySource
	mu   sync.Mutex
	pBuf []byte
	gBuf []byte
	sBuf []byte
}

// NewDecoder constructs an AC telemetry decoder backed by mem.
func NewDecoder(mem shm.MemorySource) *Decoder {
	return &Decoder{
		mem:  mem,
		pBuf: make([]byte, maxMapBufSize),
		gBuf: make([]byte, maxMapBufSize),
		sBuf: make([]byte, maxMapBufSize),
	}
}

func (d *Decoder) SimID() protocol.SimID { return protocol.SimAC }
func (d *Decoder) Experimental() bool    { return false }
func (d *Decoder) OfflineCapable() bool  { return true }

// Decode reads AC physics, graphics, and static SHM blocks and returns a normalized TelemetryFrame.
func (d *Decoder) Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	pn, err := shm.ReadWithFallback(d.mem, PhysicsMapName, d.pBuf)
	if err != nil {
		return nil, fmt.Errorf("read ac physics: %w", err)
	}
	gn, err := shm.ReadWithFallback(d.mem, GraphicsMapName, d.gBuf)
	if err != nil {
		return nil, fmt.Errorf("read ac graphics: %w", err)
	}
	sn, err := shm.ReadWithFallback(d.mem, StaticMapName, d.sBuf)
	if err != nil {
		return nil, fmt.Errorf("read ac static: %w", err)
	}

	p, err := DecodePhysics(d.pBuf[:pn])
	if err != nil {
		return nil, err
	}
	g, err := DecodeGraphics(d.gBuf[:gn])
	if err != nil {
		return nil, err
	}
	s, err := DecodeStatic(d.sBuf[:sn])
	if err != nil {
		return nil, err
	}

	flags := make([]string, 0, 2)
	flagName := acFlagName(g.Flag)
	if flagName != "" {
		flags = append(flags, flagName)
	}
	if g.PenaltyTime > 0 && flagName != "penalty" {
		flags = append(flags, "penalty")
	}

	assists := make([]string, 0, 5)
	if s.AidStability > 0 {
		assists = append(assists, "stability")
	}
	if s.AidAutoCltch {
		assists = append(assists, "auto_clutch")
	}
	if s.AidAutoBlip {
		assists = append(assists, "auto_blip")
	}
	if p.TC > 0 {
		assists = append(assists, "tc")
	}
	if p.ABS > 0 {
		assists = append(assists, "abs")
	}

	frame := &protocol.TelemetryFrame{
		RigID:               rigID,
		Sim:                 protocol.SimAC,
		TimestampMs:         nowMs,
		TrackSlug:           common.Slugify(s.Track),
		CarSlug:             common.Slugify(s.CarModel),
		SpeedKmh:            p.SpeedKmh,
		RPM:                 p.RPM,
		Gear:                p.Gear,
		Throttle:            p.Gas,
		Brake:               p.Brake,
		Steer:               p.SteerAngle,
		LapNumber:           g.CompletedLaps,
		CurrentLapMs:        g.CurrentLapMs,
		SectorIndex:         g.CurrentSectorIndex,
		NormalizedSplinePos: g.NormalizedCarPosition,
		WorldX:              g.WorldX,
		WorldZ:              g.WorldZ,
		IsValidLap:          g.PenaltyTime <= 0 && g.Flag != 3 && g.Flag != 6 && p.NumberOfTyresOut < 4,
		InPit:               g.IsInPit,
		Flags:               flags,
		AssistsUsed:         assists,
	}
	if g.LastLapMs > 0 {
		v := g.LastLapMs
		frame.LastLapMs = &v
	}
	if g.BestLapMs > 0 {
		v := g.BestLapMs
		frame.BestLapMs = &v
	}
	return frame, nil
}

func acFlagName(code int32) string {
	switch code {
	case 1:
		return "blue"
	case 2:
		return "yellow"
	case 3:
		return "black"
	case 4:
		return "white"
	case 5:
		return "checkered"
	case 6:
		return "penalty"
	default:
		return ""
	}
}
