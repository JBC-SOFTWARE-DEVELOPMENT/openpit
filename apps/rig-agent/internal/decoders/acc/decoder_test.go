// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package acc_test

import (
	"encoding/binary"
	"math"
	"testing"
	"unicode/utf16"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/ac"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/acc"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

func appendString(buf []byte, s string) []byte {
	var lenBuf [2]byte
	binary.LittleEndian.PutUint16(lenBuf[:], uint16(len(s)))
	buf = append(buf, lenBuf[:]...)
	return append(buf, []byte(s)...)
}

func appendF32(buf []byte, v float32) []byte {
	var b [4]byte
	binary.LittleEndian.PutUint32(b[:], math.Float32bits(v))
	return append(buf, b[:]...)
}

func appendI32(buf []byte, v int32) []byte {
	var b [4]byte
	binary.LittleEndian.PutUint32(b[:], uint32(v))
	return append(buf, b[:]...)
}

func appendU16(buf []byte, v uint16) []byte {
	var b [2]byte
	binary.LittleEndian.PutUint16(b[:], v)
	return append(buf, b[:]...)
}

func appendLapInfo(buf []byte, lapMs int32, carIdx, drvIdx uint16, splits []int32, invalid bool) []byte {
	buf = appendI32(buf, lapMs)
	buf = appendU16(buf, carIdx)
	buf = appendU16(buf, drvIdx)
	buf = append(buf, byte(len(splits)))
	for _, s := range splits {
		buf = appendI32(buf, s)
	}
	inv := byte(0)
	validForBest := byte(1)
	if invalid {
		inv = 1
		validForBest = 0
	}
	return append(buf, inv, validForBest, 0, 0)
}

func TestACCUDPBroadcastingPackets(t *testing.T) {
	dec := acc.NewDecoder(shm.NewSnapshotReader())

	// 1. RegistrationResult (type 1)
	reg := []byte{1}
	reg = appendI32(reg, 7) // connectionId
	reg = append(reg, 1, 1) // success=1, readonly=1
	reg = appendString(reg, "")
	if err := dec.HandlePacket(reg); err != nil {
		t.Fatalf("RegistrationResult error: %v", err)
	}

	// 2. TrackData (type 5)
	track := []byte{5}
	track = appendI32(track, 7)
	track = appendString(track, "Spa-Francorchamps")
	track = appendI32(track, 12)
	track = appendI32(track, 7004)
	if err := dec.HandlePacket(track); err != nil {
		t.Fatalf("TrackData error: %v", err)
	}

	// 3. EntryListCar (type 6)
	entry := []byte{6}
	entry = appendU16(entry, 3) // carIndex
	entry = append(entry, 16)   // carModelType (e.g. Porsche 991 II GT3 R)
	entry = appendString(entry, "OpenPit Racing")
	entry = appendI32(entry, 44)
	entry = append(entry, 0, 0, 0)
	if err := dec.HandlePacket(entry); err != nil {
		t.Fatalf("EntryListCar error: %v", err)
	}

	// 4. RealtimeUpdate (type 2) focusing carIndex 3
	rtu := []byte{2}
	rtu = appendU16(rtu, 1)
	rtu = appendU16(rtu, 0)
	rtu = append(rtu, 10, 5) // race, session active
	rtu = appendF32(rtu, 120000)
	rtu = appendF32(rtu, 600000)
	rtu = appendI32(rtu, 3) // focusedCarIndex
	rtu = appendString(rtu, "Heli")
	rtu = appendString(rtu, "cam1")
	rtu = appendString(rtu, "Basic HUD")
	rtu = append(rtu, 0) // isReplayPlaying
	rtu = appendF32(rtu, 50400)
	rtu = append(rtu, 22, 29, 10, 0, 0)
	rtu = appendLapInfo(rtu, 136500, 3, 0, []int32{40000, 60000, 36500}, false)
	if err := dec.HandlePacket(rtu); err != nil {
		t.Fatalf("RealtimeUpdate error: %v", err)
	}

	// 5. RealtimeCarUpdate (type 3) for carIndex 3
	rcu := []byte{3}
	rcu = appendU16(rcu, 3)
	rcu = appendU16(rcu, 0)
	rcu = append(rcu, 1) // driverCount
	rcu = append(rcu, 4) // gear (4 => 3rd gear)
	rcu = appendF32(rcu, 220.5)
	rcu = appendF32(rcu, -99.25)
	rcu = appendF32(rcu, 1.57)
	rcu = append(rcu, 1) // Track
	rcu = appendU16(rcu, 248)
	rcu = appendU16(rcu, 1)
	rcu = appendU16(rcu, 1)
	rcu = appendU16(rcu, 1)
	rcu = appendF32(rcu, 0.52)
	rcu = appendU16(rcu, 6)
	rcu = appendI32(rcu, -120)
	rcu = appendLapInfo(rcu, 136500, 3, 0, []int32{40000, 60000, 36500}, false) // best
	rcu = appendLapInfo(rcu, 137200, 3, 0, []int32{40200, 60400, 36600}, false) // last
	rcu = appendLapInfo(rcu, 68400, 3, 0, []int32{40100}, false)                // current
	if err := dec.HandlePacket(rcu); err != nil {
		t.Fatalf("RealtimeCarUpdate error: %v", err)
	}

	frame, err := dec.Decode("rig-2", 9999)
	if err != nil {
		t.Fatalf("Decode error: %v", err)
	}
	if frame.Sim != protocol.SimACC || frame.TrackSlug != "spa_francorchamps" {
		t.Fatalf("unexpected sim/track: %q/%q", frame.Sim, frame.TrackSlug)
	}
	if frame.SpeedKmh != 248 || frame.Gear != 3 || frame.LapNumber != 6 {
		t.Fatalf("unexpected telemetry: speed=%v gear=%d lap=%d", frame.SpeedKmh, frame.Gear, frame.LapNumber)
	}
	if frame.CurrentLapMs != 68400 || frame.BestLapMs == nil || *frame.BestLapMs != 136500 || frame.LastLapMs == nil || *frame.LastLapMs != 137200 {
		t.Fatalf("unexpected lap times: cur=%v best=%v last=%v", frame.CurrentLapMs, frame.BestLapMs, frame.LastLapMs)
	}
	if math.Abs(frame.NormalizedSplinePos-0.52) > 1e-5 {
		t.Fatalf("spline = %v", frame.NormalizedSplinePos)
	}
	foundVerified := false
	for _, f := range frame.Flags {
		if f == "verified" {
			foundVerified = true
		}
	}
	if !foundVerified {
		t.Fatalf("expected verified flag in %v", frame.Flags)
	}
}

func TestACCSharedMemoryFallback(t *testing.T) {
	mem := shm.NewSnapshotReader()
	p := make([]byte, ac.MinPhysicsSize)
	binary.LittleEndian.PutUint32(p[16:20], 3) // 2nd gear
	binary.LittleEndian.PutUint32(p[20:24], 6800)
	binary.LittleEndian.PutUint32(p[28:32], math.Float32bits(145))

	// ACC SPageFileGraphic layout:
	// activeCars at 252, carCoordinates[60][3] at 256..975, carID[60] at 976..1215,
	// playerCarID at 1216, penaltyTime at 1220, flag at 1224.
	g := make([]byte, acc.MinGraphicsSize)
	binary.LittleEndian.PutUint32(g[140:144], 25000)
	binary.LittleEndian.PutUint32(g[248:252], math.Float32bits(0.25))
	binary.LittleEndian.PutUint32(g[252:256], 2) // activeCars = 2
	// car index 0: carID 10
	binary.LittleEndian.PutUint32(g[976:980], 10)
	// car index 1: carID 77 (player) with coords (321.5, 9.0, -654.25)
	binary.LittleEndian.PutUint32(g[256+12:256+16], math.Float32bits(321.5))
	binary.LittleEndian.PutUint32(g[256+16:256+20], math.Float32bits(9.0))
	binary.LittleEndian.PutUint32(g[256+20:256+24], math.Float32bits(-654.25))
	binary.LittleEndian.PutUint32(g[976+4:976+8], 77)
	binary.LittleEndian.PutUint32(g[1216:1220], 77)                       // playerCarID
	binary.LittleEndian.PutUint32(g[1220:1224], math.Float32bits(2.5))    // penaltyTime
	binary.LittleEndian.PutUint32(g[1224:1228], 6)                        // penalty flag

	s := make([]byte, ac.MinStaticSize)
	for i, ch := range utf16.Encode([]rune("brands_hatch")) {
		binary.LittleEndian.PutUint16(s[134+i*2:136+i*2], ch)
	}
	for i, ch := range utf16.Encode([]rune("amr_v8_vantage_gt3")) {
		binary.LittleEndian.PutUint16(s[68+i*2:70+i*2], ch)
	}
	mem.Set("acpmf_physics", p)
	mem.Set("acpmf_graphics", g)
	mem.Set("acpmf_static", s)

	frame, err := acc.NewDecoder(mem).Decode("rig-2", 1234)
	if err != nil {
		t.Fatalf("SHM fallback failed: %v", err)
	}
	if frame.Sim != protocol.SimACC || frame.TrackSlug != "brands_hatch" || frame.SpeedKmh != 145 {
		t.Fatalf("unexpected fallback frame: %+v", frame)
	}
	if math.Abs(frame.WorldX-321.5) > 1e-4 || math.Abs(frame.WorldZ+654.25) > 1e-4 {
		t.Fatalf("expected ACC player coords (321.5, -654.25), got (%v, %v)", frame.WorldX, frame.WorldZ)
	}
	if frame.IsValidLap {
		t.Fatal("expected invalid lap with penaltyTime > 0 and penalty flag")
	}
	hasFallback := false
	penaltyCount := 0
	for _, f := range frame.Flags {
		if f == "shm_fallback" {
			hasFallback = true
		}
		if f == "penalty" {
			penaltyCount++
		}
	}
	if !hasFallback {
		t.Fatalf("expected shm_fallback flag in %v", frame.Flags)
	}
	if penaltyCount != 1 {
		t.Fatalf("expected single penalty flag, got %v", frame.Flags)
	}
}

func TestACCDeterministicFallbackAndFocusedOverflow(t *testing.T) {
	dec := acc.NewDecoder(shm.NewSnapshotReader())

	// Insert carIndex 9 then carIndex 2.
	for _, tc := range []struct {
		idx uint16
		kmh uint16
	}{{9, 100}, {2, 200}} {
		rcu := []byte{3}
		rcu = appendU16(rcu, tc.idx)
		rcu = appendU16(rcu, 0)
		rcu = append(rcu, 1, 3)
		rcu = appendF32(rcu, 0)
		rcu = appendF32(rcu, 0)
		rcu = appendF32(rcu, 0)
		rcu = append(rcu, 1)
		rcu = appendU16(rcu, tc.kmh)
		rcu = appendU16(rcu, 1)
		rcu = appendU16(rcu, 1)
		rcu = appendU16(rcu, 1)
		rcu = appendF32(rcu, 0.1)
		rcu = appendU16(rcu, 1)
		rcu = appendI32(rcu, 0)
		rcu = appendLapInfo(rcu, 0, tc.idx, 0, nil, false)
		rcu = appendLapInfo(rcu, 0, tc.idx, 0, nil, false)
		rcu = appendLapInfo(rcu, 1000, tc.idx, 0, nil, false)
		if err := dec.HandlePacket(rcu); err != nil {
			t.Fatalf("rcu %d: %v", tc.idx, err)
		}
	}

	// Set focusedCarIndex to 65538 (exceeds uint16, wraps to 2 if cast unguarded).
	rtu := []byte{2}
	rtu = appendU16(rtu, 1)
	rtu = appendU16(rtu, 0)
	rtu = append(rtu, 10, 5)
	rtu = appendF32(rtu, 1000)
	rtu = appendF32(rtu, 2000)
	rtu = appendI32(rtu, 65538)
	rtu = appendString(rtu, "H")
	rtu = appendString(rtu, "c")
	rtu = appendString(rtu, "h")
	rtu = append(rtu, 0)
	rtu = appendF32(rtu, 0)
	rtu = append(rtu, 20, 20, 0, 0, 0)
	rtu = appendLapInfo(rtu, 0, 0, 0, nil, false)
	if err := dec.HandlePacket(rtu); err != nil {
		t.Fatalf("rtu: %v", err)
	}

	// Fallback must deterministically choose lowest carIndex (2 => 200 km/h) across repeated calls.
	for i := 0; i < 10; i++ {
		f, err := dec.Decode("rig-2", 5000)
		if err != nil {
			t.Fatalf("decode %d: %v", i, err)
		}
		if f.SpeedKmh != 200 {
			t.Fatalf("call %d: got speed %v, want deterministic lowest carIndex (200)", i, f.SpeedKmh)
		}
	}
}

func TestACCTruncatedPacketNoPanic(t *testing.T) {
	dec := acc.NewDecoder(shm.NewSnapshotReader())
	for _, pkt := range [][]byte{{}, {1, 2}, {2, 0}, {3, 1, 2, 3}, {5, 0}, {99, 1, 2, 3}} {
		if err := dec.HandlePacket(pkt); err == nil {
			t.Fatalf("expected error for packet %v", pkt)
		}
	}
}
