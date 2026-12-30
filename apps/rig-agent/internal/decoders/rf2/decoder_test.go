// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package rf2_test

import (
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/rf2"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

func makeRF2Fixtures() (tel, sco []byte) {
	tel = make([]byte, rf2.MinTelemetrySize)
	binary.LittleEndian.PutUint32(tel[0:4], 10)  // versionUpdateBegin
	binary.LittleEndian.PutUint32(tel[4:8], 10)  // versionUpdateEnd
	binary.LittleEndian.PutUint32(tel[12:16], 1) // numVehicles
	v := 16
	binary.LittleEndian.PutUint32(tel[v:v+4], 42)    // mID
	binary.LittleEndian.PutUint32(tel[v+20:v+24], 3) // lapNumber
	binary.LittleEndian.PutUint64(tel[v+12:v+20], math.Float64bits(200.0))
	binary.LittleEndian.PutUint64(tel[v+24:v+32], math.Float64bits(155.0))
	copy(tel[v+32:v+96], "Oreca 07 LMP2")
	copy(tel[v+96:v+160], "Circuit de la Sarthe")
	binary.LittleEndian.PutUint64(tel[v+160:v+168], math.Float64bits(50.0))  // posX
	binary.LittleEndian.PutUint64(tel[v+176:v+184], math.Float64bits(-80.0)) // posZ
	// velocity (30, 0, 40) => speed = 50 m/s = 180 km/h
	binary.LittleEndian.PutUint64(tel[v+184:v+192], math.Float64bits(30.0))
	binary.LittleEndian.PutUint64(tel[v+192:v+200], math.Float64bits(0.0))
	binary.LittleEndian.PutUint64(tel[v+200:v+208], math.Float64bits(40.0))
	binary.LittleEndian.PutUint32(tel[v+352:v+356], 5) // gear
	binary.LittleEndian.PutUint64(tel[v+356:v+364], math.Float64bits(8100.0))
	binary.LittleEndian.PutUint64(tel[v+388:v+396], math.Float64bits(0.95))
	binary.LittleEndian.PutUint64(tel[v+396:v+404], math.Float64bits(0.05))
	binary.LittleEndian.PutUint64(tel[v+404:v+412], math.Float64bits(-0.1))

	sco = make([]byte, rf2.MinScoringSize)
	binary.LittleEndian.PutUint32(sco[0:4], 10)
	binary.LittleEndian.PutUint32(sco[4:8], 10)
	copy(sco[12:76], "Circuit de la Sarthe")
	binary.LittleEndian.PutUint64(sco[80:88], math.Float64bits(200.0))     // mCurrentET
	binary.LittleEndian.PutUint64(sco[100:108], math.Float64bits(13626.0)) // total track length
	binary.LittleEndian.PutUint32(sco[116:120], 1)                         // mNumVehicles
	vs := rf2.ScoringVehiclesOffset
	binary.LittleEndian.PutUint32(sco[vs:vs+4], 42) // mID
	copy(sco[vs+36:vs+100], "Oreca 07 LMP2")
	binary.LittleEndian.PutUint16(sco[vs+100:vs+102], 3) // mTotalLaps
	sco[vs+102] = 2                                      // mSector: 2 => sector index 1
	binary.LittleEndian.PutUint64(sco[vs+104:vs+112], math.Float64bits(6813.0))
	binary.LittleEndian.PutUint64(sco[vs+144:vs+152], math.Float64bits(212.5)) // best
	binary.LittleEndian.PutUint64(sco[vs+168:vs+176], math.Float64bits(214.0)) // last
	sco[vs+196] = 1                                                            // mIsPlayer
	sco[vs+198] = 0                                                            // mInPits
	binary.LittleEndian.PutUint64(sco[vs+256:vs+264], math.Float64bits(155.0)) // mLapStartET
	return tel, sco
}

func TestRF2ScoringOffsetMatchesPack4(t *testing.T) {
	if rf2.ScoringVehiclesOffset != 552 {
		t.Fatalf("ScoringVehiclesOffset = %d, want 552 (12 header + 540 rF2ScoringInfo)", rf2.ScoringVehiclesOffset)
	}
}

func TestRF2DecodeValidFrame(t *testing.T) {
	mem := shm.NewSnapshotReader()
	tel, sco := makeRF2Fixtures()
	mem.Set("$rFactor2SMMP_Telemetry$", tel)
	mem.Set("$rFactor2SMMP_Scoring$", sco)

	frame, err := rf2.NewDecoder(mem).Decode("rig-5", 11000)
	if err != nil {
		t.Fatalf("Decode error: %v", err)
	}
	if frame.Sim != protocol.SimRF2 {
		t.Fatalf("sim = %q", frame.Sim)
	}
	if math.Abs(frame.SpeedKmh-180.0) > 1e-4 || frame.RPM != 8100 || frame.Gear != 5 {
		t.Fatalf("speed/rpm/gear = %v/%v/%d", frame.SpeedKmh, frame.RPM, frame.Gear)
	}
	if math.Abs(frame.NormalizedSplinePos-0.5) > 1e-4 {
		t.Fatalf("spline = %v, want 0.5", frame.NormalizedSplinePos)
	}
	if frame.CurrentLapMs != 45000 || frame.BestLapMs == nil || *frame.BestLapMs != 212500 || frame.LastLapMs == nil || *frame.LastLapMs != 214000 {
		t.Fatalf("lap times = %v / %v / %v", frame.CurrentLapMs, frame.BestLapMs, frame.LastLapMs)
	}
	if frame.SectorIndex != 1 || frame.TrackSlug != "circuit_de_la_sarthe" || frame.CarSlug != "oreca_07_lmp2" {
		t.Fatalf("unexpected metadata: %+v", frame)
	}
}

func TestRF2MatchesPlayerVehicleIDInTelemetry(t *testing.T) {
	const telStride = 452
	tel := make([]byte, 16+2*telStride)
	binary.LittleEndian.PutUint32(tel[0:4], 1)
	binary.LittleEndian.PutUint32(tel[4:8], 1)
	binary.LittleEndian.PutUint32(tel[12:16], 2)

	// Vehicle 0: AI (mID = 10), speed 10 m/s
	binary.LittleEndian.PutUint32(tel[16:20], 10)
	binary.LittleEndian.PutUint64(tel[16+184:16+192], math.Float64bits(10.0))
	// Vehicle 1: Player (mID = 77), speed 60 m/s (216 km/h)
	v1 := 16 + telStride
	binary.LittleEndian.PutUint32(tel[v1:v1+4], 77)
	binary.LittleEndian.PutUint64(tel[v1+184:v1+192], math.Float64bits(60.0))
	binary.LittleEndian.PutUint64(tel[v1+356:v1+364], math.Float64bits(7500.0))

	sco := make([]byte, rf2.ScoringVehiclesOffset+2*584)
	binary.LittleEndian.PutUint32(sco[0:4], 1)
	binary.LittleEndian.PutUint32(sco[4:8], 1)
	binary.LittleEndian.PutUint32(sco[116:120], 2)
	s1 := rf2.ScoringVehiclesOffset + 584
	binary.LittleEndian.PutUint32(sco[s1:s1+4], 77) // player mID
	sco[s1+196] = 1

	mem := shm.NewSnapshotReader()
	mem.Set("$rFactor2SMMP_Telemetry$", tel)
	mem.Set("$rFactor2SMMP_Scoring$", sco)

	frame, err := rf2.NewDecoder(mem).Decode("rig-5", 12000)
	if err != nil {
		t.Fatalf("Decode error: %v", err)
	}
	if math.Abs(frame.SpeedKmh-216.0) > 1e-4 || frame.RPM != 7500 {
		t.Fatalf("expected player vehicle (216 km/h, 7500 RPM), got speed=%v rpm=%v", frame.SpeedKmh, frame.RPM)
	}
}

func TestRF2OverflowProducesFiniteJSON(t *testing.T) {
	mem := shm.NewSnapshotReader()
	tel, sco := makeRF2Fixtures()
	huge := math.MaxFloat64 / 2
	binary.LittleEndian.PutUint64(tel[16+184:16+192], math.Float64bits(huge))
	binary.LittleEndian.PutUint64(sco[80:88], math.Float64bits(huge))
	binary.LittleEndian.PutUint64(sco[rf2.ScoringVehiclesOffset+144:rf2.ScoringVehiclesOffset+152], math.Float64bits(huge))
	binary.LittleEndian.PutUint64(sco[rf2.ScoringVehiclesOffset+168:rf2.ScoringVehiclesOffset+176], math.Float64bits(huge))
	binary.LittleEndian.PutUint64(sco[rf2.ScoringVehiclesOffset+256:rf2.ScoringVehiclesOffset+264], math.Float64bits(1.0))
	mem.Set("$rFactor2SMMP_Telemetry$", tel)
	mem.Set("$rFactor2SMMP_Scoring$", sco)

	frame, err := rf2.NewDecoder(mem).Decode("rig-5", 12000)
	if err != nil {
		t.Fatalf("Decode error: %v", err)
	}
	if _, err := json.Marshal(frame); err != nil {
		t.Fatalf("json.Marshal failed on overflow frame: %v", err)
	}
	if frame.SpeedKmh != 0 || frame.CurrentLapMs != 0 || frame.BestLapMs != nil || frame.LastLapMs != nil {
		t.Fatalf("expected non-finite fields sanitized, got %+v", frame)
	}
}

func TestRF2TornWriteAndTruncatedBuffers(t *testing.T) {
	mem := shm.NewSnapshotReader()
	tel, sco := makeRF2Fixtures()
	binary.LittleEndian.PutUint32(tel[4:8], 99) // mismatch begin/end
	mem.Set("$rFactor2SMMP_Telemetry$", tel)
	mem.Set("$rFactor2SMMP_Scoring$", sco)
	if _, err := rf2.NewDecoder(mem).Decode("rig-5", 1000); err == nil {
		t.Fatal("expected error for torn frame")
	}

	mem.Set("$rFactor2SMMP_Telemetry$", make([]byte, 16))
	if _, err := rf2.NewDecoder(mem).Decode("rig-5", 1000); err == nil {
		t.Fatal("expected error for truncated telemetry")
	}
}
