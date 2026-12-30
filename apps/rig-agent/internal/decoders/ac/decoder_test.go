// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package ac_test

import (
	"encoding/binary"
	"math"
	"testing"
	"unicode/utf16"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/ac"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

func putUTF16(dst []byte, off int, s string) {
	u := utf16.Encode([]rune(s))
	for i, ch := range u {
		binary.LittleEndian.PutUint16(dst[off+i*2:off+i*2+2], ch)
	}
}

func makeFixtures() (physics, graphics, static []byte) {
	physics = make([]byte, ac.MinPhysicsSize)
	binary.LittleEndian.PutUint32(physics[0:4], 42)
	binary.LittleEndian.PutUint32(physics[4:8], math.Float32bits(0.85))
	binary.LittleEndian.PutUint32(physics[8:12], math.Float32bits(0.15))
	binary.LittleEndian.PutUint32(physics[16:20], 5) // AC 5 = 4th gear
	binary.LittleEndian.PutUint32(physics[20:24], 7650)
	binary.LittleEndian.PutUint32(physics[24:28], math.Float32bits(-0.25))
	binary.LittleEndian.PutUint32(physics[28:32], math.Float32bits(212.5))
	binary.LittleEndian.PutUint32(physics[204:208], math.Float32bits(0.5)) // tc
	binary.LittleEndian.PutUint32(physics[244:248], 2)                     // numberOfTyresOut
	binary.LittleEndian.PutUint32(physics[252:256], math.Float32bits(0.3)) // abs

	graphics = make([]byte, ac.MinGraphicsSize)
	binary.LittleEndian.PutUint32(graphics[0:4], 42)
	binary.LittleEndian.PutUint32(graphics[4:8], 2) // LIVE
	binary.LittleEndian.PutUint32(graphics[132:136], 4)
	binary.LittleEndian.PutUint32(graphics[140:144], 54321)
	binary.LittleEndian.PutUint32(graphics[144:148], 108450)
	binary.LittleEndian.PutUint32(graphics[148:152], 107900)
	binary.LittleEndian.PutUint32(graphics[160:164], 0) // isInPit
	binary.LittleEndian.PutUint32(graphics[164:168], 2) // currentSectorIndex
	binary.LittleEndian.PutUint32(graphics[248:252], math.Float32bits(0.67))
	binary.LittleEndian.PutUint32(graphics[252:256], math.Float32bits(110.25)) // X
	binary.LittleEndian.PutUint32(graphics[256:260], math.Float32bits(12.0))   // Y
	binary.LittleEndian.PutUint32(graphics[260:264], math.Float32bits(-48.5))  // Z
	binary.LittleEndian.PutUint32(graphics[264:268], math.Float32bits(0.0))    // penaltyTime
	binary.LittleEndian.PutUint32(graphics[268:272], 2)                        // yellow flag

	static = make([]byte, ac.MinStaticSize)
	putUTF16(static, 68, "ks_porsche_911_gt3_r_2016")
	putUTF16(static, 134, "monza")
	putUTF16(static, 200, "Alex")
	binary.LittleEndian.PutUint32(static[400:404], 3) // sectorCount
	binary.LittleEndian.PutUint32(static[484:488], math.Float32bits(0.2))
	binary.LittleEndian.PutUint32(static[488:492], 1) // autoClutch
	return physics, graphics, static
}

func TestDecodeValidACFrame(t *testing.T) {
	mem := shm.NewSnapshotReader()
	p, g, s := makeFixtures()
	mem.Set("acpmf_physics", p)
	mem.Set("acpmf_graphics", g)
	mem.Set("acpmf_static", s)

	dec := ac.NewDecoder(mem)
	frame, err := dec.Decode("rig-1", 1700000001000)
	if err != nil {
		t.Fatalf("Decode failed: %v", err)
	}
	if frame.Sim != protocol.SimAC {
		t.Fatalf("sim = %q, want ac", frame.Sim)
	}
	if frame.TrackSlug != "monza" || frame.CarSlug != "ks_porsche_911_gt3_r_2016" {
		t.Fatalf("track/car = %q/%q", frame.TrackSlug, frame.CarSlug)
	}
	if frame.SpeedKmh != 212.5 || frame.RPM != 7650 || frame.Gear != 4 {
		t.Fatalf("speed/rpm/gear = %v/%v/%v", frame.SpeedKmh, frame.RPM, frame.Gear)
	}
	if math.Abs(frame.Throttle-0.85) > 1e-5 || math.Abs(frame.Brake-0.15) > 1e-5 || math.Abs(frame.Steer+0.25) > 1e-5 {
		t.Fatalf("inputs = %v/%v/%v", frame.Throttle, frame.Brake, frame.Steer)
	}
	if frame.LapNumber != 4 || frame.CurrentLapMs != 54321 {
		t.Fatalf("lap = %d / %v", frame.LapNumber, frame.CurrentLapMs)
	}
	if frame.LastLapMs == nil || *frame.LastLapMs != 108450 {
		t.Fatalf("lastLapMs = %v", frame.LastLapMs)
	}
	if frame.BestLapMs == nil || *frame.BestLapMs != 107900 {
		t.Fatalf("bestLapMs = %v", frame.BestLapMs)
	}
	if frame.SectorIndex != 2 || math.Abs(frame.NormalizedSplinePos-0.67) > 1e-5 {
		t.Fatalf("sector/spline = %d / %v", frame.SectorIndex, frame.NormalizedSplinePos)
	}
	if math.Abs(frame.WorldX-110.25) > 1e-5 || math.Abs(frame.WorldZ+48.5) > 1e-5 {
		t.Fatalf("world = %v / %v", frame.WorldX, frame.WorldZ)
	}
	if !frame.IsValidLap || frame.InPit {
		t.Fatalf("valid/inPit = %v/%v", frame.IsValidLap, frame.InPit)
	}
	if len(frame.Flags) != 1 || frame.Flags[0] != "yellow" {
		t.Fatalf("flags = %v", frame.Flags)
	}
	if len(frame.AssistsUsed) != 4 {
		t.Fatalf("assistsUsed = %v, want stability,auto_clutch,tc,abs", frame.AssistsUsed)
	}
}

func TestACOffTrackPenaltyInvalidatesLap(t *testing.T) {
	mem := shm.NewSnapshotReader()
	p, g, s := makeFixtures()
	binary.LittleEndian.PutUint32(p[244:248], 4) // 4 tyres out
	mem.Set("Local\\acpmf_physics", p)
	mem.Set("Local\\acpmf_graphics", g)
	mem.Set("Local\\acpmf_static", s)

	frame, err := ac.NewDecoder(mem).Decode("rig-1", 1000)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if frame.IsValidLap {
		t.Fatal("expected invalid lap with 4 tyres out")
	}
}

func TestACNoDuplicatePenaltyFlag(t *testing.T) {
	mem := shm.NewSnapshotReader()
	p, g, s := makeFixtures()
	binary.LittleEndian.PutUint32(g[264:268], math.Float32bits(5.0)) // penaltyTime > 0
	binary.LittleEndian.PutUint32(g[268:272], 6)                       // penalty flag
	mem.Set("acpmf_physics", p)
	mem.Set("acpmf_graphics", g)
	mem.Set("acpmf_static", s)

	frame, err := ac.NewDecoder(mem).Decode("rig-1", 1000)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	count := 0
	for _, f := range frame.Flags {
		if f == "penalty" {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("expected exactly 1 penalty flag, got %v", frame.Flags)
	}
}

func TestACTruncatedBuffersReturnErrorNoPanic(t *testing.T) {
	mem := shm.NewSnapshotReader()
	mem.Set("acpmf_physics", make([]byte, 8))
	mem.Set("acpmf_graphics", make([]byte, 12))
	mem.Set("acpmf_static", make([]byte, 16))

	if _, err := ac.NewDecoder(mem).Decode("rig-1", 1000); err == nil {
		t.Fatal("expected error for truncated buffers")
	}
}
