// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package ams2_test

import (
	"encoding/binary"
	"math"
	"testing"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/ams2"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

func TestAMS2DecodeSharedMemory(t *testing.T) {
	buf := make([]byte, ams2.MinSharedMemorySize)
	binary.LittleEndian.PutUint32(buf[0:4], 13)  // version
	binary.LittleEndian.PutUint32(buf[8:12], 2)  // gameState ingame playing
	binary.LittleEndian.PutUint32(buf[20:24], 0) // viewed participant index
	binary.LittleEndian.PutUint32(buf[24:28], 1) // num participants

	// Participant 0 at offset 28
	p := 28
	buf[p] = 1
	copy(buf[p+4:p+68], "Driver One")
	binary.LittleEndian.PutUint32(buf[p+68:p+72], math.Float32bits(33.5))   // worldX
	binary.LittleEndian.PutUint32(buf[p+72:p+76], math.Float32bits(5.0))    // worldY
	binary.LittleEndian.PutUint32(buf[p+76:p+80], math.Float32bits(-120.0)) // worldZ
	binary.LittleEndian.PutUint32(buf[p+80:p+84], math.Float32bits(2154.5)) // lapDistance
	binary.LittleEndian.PutUint32(buf[p+84:p+88], 2)                        // racePosition
	binary.LittleEndian.PutUint32(buf[p+88:p+92], 5)                        // lapsCompleted
	binary.LittleEndian.PutUint32(buf[p+92:p+96], 6)                        // currentLap
	binary.LittleEndian.PutUint32(buf[p+96:p+100], 1)                       // currentSector

	copy(buf[6444:6508], "McLaren 720S GT3")
	copy(buf[6576:6640], "Interlagos")
	binary.LittleEndian.PutUint32(buf[6704:6708], math.Float32bits(4309.0)) // trackLength
	buf[6712] = 0                                                           // lapInvalidated = false
	binary.LittleEndian.PutUint32(buf[6716:6720], math.Float32bits(91.5))   // bestLapTime
	binary.LittleEndian.PutUint32(buf[6720:6724], math.Float32bits(92.0))   // lastLapTime
	binary.LittleEndian.PutUint32(buf[6724:6728], math.Float32bits(45.25))  // currentTime
	binary.LittleEndian.PutUint32(buf[6808:6812], 0)                        // pitMode
	binary.LittleEndian.PutUint32(buf[6848:6852], math.Float32bits(60.0))   // mSpeed = 60 m/s = 216 km/h
	binary.LittleEndian.PutUint32(buf[6852:6856], math.Float32bits(7900))   // rpm
	binary.LittleEndian.PutUint32(buf[6860:6864], math.Float32bits(0.1))    // brake
	binary.LittleEndian.PutUint32(buf[6864:6868], math.Float32bits(0.8))    // throttle
	binary.LittleEndian.PutUint32(buf[6872:6876], math.Float32bits(-0.3))   // steering
	binary.LittleEndian.PutUint32(buf[6876:6880], 5)                        // gear 5

	mem := shm.NewSnapshotReader()
	mem.Set("$pcars2$", buf)

	frame, err := ams2.NewDecoder(mem).Decode("rig-4", 8000)
	if err != nil {
		t.Fatalf("Decode error: %v", err)
	}
	if frame.Sim != protocol.SimAMS2 {
		t.Fatalf("sim = %q", frame.Sim)
	}
	if math.Abs(frame.SpeedKmh-216.0) > 1e-4 {
		t.Fatalf("speed = %v, want 216", frame.SpeedKmh)
	}
	if frame.TrackSlug != "interlagos" || frame.CarSlug != "mclaren_720s_gt3" {
		t.Fatalf("track/car = %q/%q", frame.TrackSlug, frame.CarSlug)
	}
	if math.Abs(frame.NormalizedSplinePos-0.5) > 1e-3 {
		t.Fatalf("spline = %v, want ~0.5", frame.NormalizedSplinePos)
	}
	if frame.LapNumber != 5 || frame.SectorIndex != 1 || !frame.IsValidLap || frame.InPit {
		t.Fatalf("unexpected frame state: %+v", frame)
	}
	if frame.BestLapMs == nil || *frame.BestLapMs != 91500 || frame.LastLapMs == nil || *frame.LastLapMs != 92000 {
		t.Fatalf("unexpected lap times: %v / %v", frame.BestLapMs, frame.LastLapMs)
	}
}

func TestAMS2DecodeUDPPacket5606(t *testing.T) {
	pkt := make([]byte, ams2.MinUDPTelemetrySize)
	pkt[10] = 0 // packetType = eCarPhysics
	pkt[29] = 51
	pkt[30] = 204
	binary.LittleEndian.PutUint32(pkt[36:40], math.Float32bits(40.0)) // 144 km/h
	binary.LittleEndian.PutUint16(pkt[40:42], 6500)
	steerByte := int8(-63)
	pkt[44] = byte(steerByte)
	pkt[45] = 0x63 // 6 gears total, current gear = 3

	frame, err := ams2.DecodeUDPPacket(pkt, "rig-4", 9000)
	if err != nil {
		t.Fatalf("DecodeUDPPacket error: %v", err)
	}
	if math.Abs(frame.SpeedKmh-144.0) > 1e-4 || frame.RPM != 6500 || frame.Gear != 3 {
		t.Fatalf("unexpected UDP frame: %+v", frame)
	}
	if math.Abs(frame.Throttle-0.8) > 0.01 || math.Abs(frame.Brake-0.2) > 0.01 || math.Abs(frame.Steer+0.496) > 0.01 {
		t.Fatalf("unexpected inputs: throttle=%v brake=%v steer=%v", frame.Throttle, frame.Brake, frame.Steer)
	}

	if _, err := ams2.DecodeUDPPacket(make([]byte, 8), "rig-4", 9000); err == nil {
		t.Fatal("expected error for truncated UDP packet")
	}
}

func TestAMS2TruncatedSHMNoPanic(t *testing.T) {
	mem := shm.NewSnapshotReader()
	mem.Set("$pcars2$", make([]byte, 128))
	if _, err := ams2.NewDecoder(mem).Decode("rig-4", 1000); err == nil {
		t.Fatal("expected error for truncated AMS2 SHM")
	}
}

func TestAMS2NegativeSectorClampedToZero(t *testing.T) {
	buf := make([]byte, ams2.MinSharedMemorySize)
	binary.LittleEndian.PutUint32(buf[0:4], 13)
	binary.LittleEndian.PutUint32(buf[20:24], 0)
	binary.LittleEndian.PutUint32(buf[24:28], 1)
	neg := int32(-1)
	binary.LittleEndian.PutUint32(buf[28+96:28+100], uint32(neg))

	frame, err := ams2.DecodeSharedMemory(buf, "rig-4", 1000)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if frame.SectorIndex != 0 {
		t.Fatalf("expected negative mCurrentSector clamped to 0, got %d", frame.SectorIndex)
	}
}
