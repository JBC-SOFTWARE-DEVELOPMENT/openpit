// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package iracing_test

import (
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/iracing"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

type varSpec struct {
	typ    int32
	offset int32
	name   string
}

func buildIRacingBuffer(yaml string, specs []varSpec, writeBuf func(b []byte)) []byte {
	const headerSize = 112
	const varHeaderSize = 144
	varHeaderOff := headerSize
	sessionInfoOff := varHeaderOff + len(specs)*varHeaderSize
	yamlBytes := []byte(yaml)
	bufOff := sessionInfoOff + len(yamlBytes) + 16
	bufLen := 128

	data := make([]byte, bufOff+bufLen)
	binary.LittleEndian.PutUint32(data[0:4], 2)   // ver
	binary.LittleEndian.PutUint32(data[4:8], 1)   // status = connected
	binary.LittleEndian.PutUint32(data[8:12], 60) // tickRate
	binary.LittleEndian.PutUint32(data[12:16], 3) // sessionInfoUpdate
	binary.LittleEndian.PutUint32(data[16:20], uint32(len(yamlBytes)))
	binary.LittleEndian.PutUint32(data[20:24], uint32(sessionInfoOff))
	binary.LittleEndian.PutUint32(data[24:28], uint32(len(specs)))
	binary.LittleEndian.PutUint32(data[28:32], uint32(varHeaderOff))
	binary.LittleEndian.PutUint32(data[32:36], 1) // numBuf
	binary.LittleEndian.PutUint32(data[36:40], uint32(bufLen))
	// varBuf[0] at offset 48
	binary.LittleEndian.PutUint32(data[48:52], 999) // tickCount
	binary.LittleEndian.PutUint32(data[52:56], uint32(bufOff))

	for i, spec := range specs {
		base := varHeaderOff + i*varHeaderSize
		binary.LittleEndian.PutUint32(data[base:base+4], uint32(spec.typ))
		binary.LittleEndian.PutUint32(data[base+4:base+8], uint32(spec.offset))
		binary.LittleEndian.PutUint32(data[base+8:base+12], 1)
		copy(data[base+16:base+48], spec.name)
	}
	copy(data[sessionInfoOff:], yamlBytes)
	writeBuf(data[bufOff : bufOff+bufLen])
	return data
}

func TestIRacingDecodeValidFrame(t *testing.T) {
	yaml := `---
WeekendInfo:
 TrackName: watkinsglen boot
 TrackDisplayName: Watkins Glen International
 OfficialSetup: 1
DriverInfo:
 DriverCarIdx: 2
 DriverSetupName: fixed_baseline.sto
 DriverSetupIsModified: 0
 Drivers:
 - CarIdx: 1
   CarScreenName: Mazda MX-5 Cup
 - CarIdx: 2
   CarScreenName: Porsche 911 GT3 R (992)
`
	specs := []varSpec{
		{4, 0, "Speed"},
		{4, 4, "RPM"},
		{2, 8, "Gear"},
		{4, 12, "Throttle"},
		{4, 16, "Brake"},
		{4, 20, "SteeringWheelAngle"},
		{2, 24, "Lap"},
		{4, 28, "LapCurrentLapTime"},
		{4, 32, "LapLastLapTime"},
		{4, 36, "LapBestLapTime"},
		{4, 40, "LapDistPct"},
		{1, 44, "OnPitRoad"},
	}

	raw := buildIRacingBuffer(yaml, specs, func(b []byte) {
		binary.LittleEndian.PutUint32(b[0:4], math.Float32bits(50.0))  // 50 m/s = 180 km/h
		binary.LittleEndian.PutUint32(b[4:8], math.Float32bits(7200))  // RPM
		binary.LittleEndian.PutUint32(b[8:12], 4)                      // Gear 4
		binary.LittleEndian.PutUint32(b[12:16], math.Float32bits(0.9)) // Throttle
		binary.LittleEndian.PutUint32(b[16:20], math.Float32bits(0.0)) // Brake
		binary.LittleEndian.PutUint32(b[20:24], math.Float32bits(math.Pi/4))
		binary.LittleEndian.PutUint32(b[24:28], 7) // Lap
		binary.LittleEndian.PutUint32(b[28:32], math.Float32bits(41.5))
		binary.LittleEndian.PutUint32(b[32:36], math.Float32bits(104.25))
		binary.LittleEndian.PutUint32(b[36:40], math.Float32bits(103.5))
		binary.LittleEndian.PutUint32(b[40:44], math.Float32bits(0.38))
		b[44] = 1 // OnPitRoad
	})

	mem := shm.NewSnapshotReader()
	mem.Set("Local\\IRSDKMemMapFileName", raw)

	frame, err := iracing.NewDecoder(mem).Decode("rig-3", 5000)
	if err != nil {
		t.Fatalf("Decode error: %v", err)
	}
	if frame.Sim != protocol.SimIRacing {
		t.Fatalf("sim = %q", frame.Sim)
	}
	if math.Abs(frame.SpeedKmh-180.0) > 1e-4 {
		t.Fatalf("speed = %v, want 180", frame.SpeedKmh)
	}
	if frame.RPM != 7200 || frame.Gear != 4 || frame.LapNumber != 7 {
		t.Fatalf("rpm/gear/lap = %v/%d/%d", frame.RPM, frame.Gear, frame.LapNumber)
	}
	if math.Abs(frame.Steer-0.25) > 1e-4 {
		t.Fatalf("steer = %v, want 0.25", frame.Steer)
	}
	if frame.CurrentLapMs != 41500 || frame.LastLapMs == nil || *frame.LastLapMs != 104250 || frame.BestLapMs == nil || *frame.BestLapMs != 103500 {
		t.Fatalf("lap times = %v / %v / %v", frame.CurrentLapMs, frame.LastLapMs, frame.BestLapMs)
	}
	if !frame.InPit {
		t.Fatal("expected inPit=true")
	}
	if frame.TrackSlug != "watkins_glen_international" {
		t.Fatalf("trackSlug = %q", frame.TrackSlug)
	}
	if frame.CarSlug != "porsche_911_gt3_r_992" {
		t.Fatalf("carSlug = %q", frame.CarSlug)
	}
	if frame.FixedSetup == nil || !*frame.FixedSetup {
		t.Fatalf("fixedSetup = %v, want true", frame.FixedSetup)
	}
}

func TestIRacingTruncatedAndCorruptNoPanic(t *testing.T) {
	mem := shm.NewSnapshotReader()
	mem.Set("Local\\IRSDKMemMapFileName", make([]byte, 32))
	if _, err := iracing.NewDecoder(mem).Decode("rig-3", 1000); err == nil {
		t.Fatal("expected error for truncated iRacing buffer")
	}

	// Valid header length but absurd numVars / out-of-bounds offset.
	corrupt := make([]byte, 128)
	binary.LittleEndian.PutUint32(corrupt[0:4], 2)
	binary.LittleEndian.PutUint32(corrupt[24:28], 10000)
	binary.LittleEndian.PutUint32(corrupt[28:32], 112)
	binary.LittleEndian.PutUint32(corrupt[32:36], 1)
	binary.LittleEndian.PutUint32(corrupt[36:40], 64)
	mem.Set("Local\\IRSDKMemMapFileName", corrupt)
	if _, err := iracing.NewDecoder(mem).Decode("rig-3", 1000); err == nil {
		t.Fatal("expected error for corrupt iRacing header")
	}
}

func TestIRacingOverflowAndHardening(t *testing.T) {
	yaml := `---
WeekendInfo:
 TrackName: laguna_seca
 IsFixedSetup: 1
DriverInfo:
 DriverCarIdx: 99
 Drivers:
 - CarIdx: 5
   CarScreenName: BMW M4 GT3
 - CarIdx: 2
   CarScreenName: Ferrari 296 GT3
`
	specs := []varSpec{
		{5, 0, "Speed"},
		{5, 8, "Lap"},
		{5, 16, "LapCurrentLapTime"},
		{5, 24, "LapLastLapTime"},
		{5, 32, "LapBestLapTime"},
	}
	huge := math.MaxFloat64 / 2 // finite itself, but overflows to +Inf when multiplied by 3.6 or 1000
	raw := buildIRacingBuffer(yaml, specs, func(b []byte) {
		binary.LittleEndian.PutUint64(b[0:8], math.Float64bits(huge))
		binary.LittleEndian.PutUint64(b[8:16], math.Float64bits(1e20))
		binary.LittleEndian.PutUint64(b[16:24], math.Float64bits(huge))
		binary.LittleEndian.PutUint64(b[24:32], math.Float64bits(huge))
		binary.LittleEndian.PutUint64(b[32:40], math.Float64bits(huge))
	})

	frame, err := iracing.DecodeBuffer(raw, "rig-3", 5000)
	if err != nil {
		t.Fatalf("DecodeBuffer error: %v", err)
	}
	if _, err := json.Marshal(frame); err != nil {
		t.Fatalf("json.Marshal failed on overflow frame: %v", err)
	}
	if frame.SpeedKmh != 0 || frame.CurrentLapMs != 0 {
		t.Fatalf("expected overflow speed/currentLapMs clamped to 0, got %v/%v", frame.SpeedKmh, frame.CurrentLapMs)
	}
	if frame.LastLapMs != nil || frame.BestLapMs != nil {
		t.Fatalf("expected non-finite last/best lap omitted, got %v/%v", frame.LastLapMs, frame.BestLapMs)
	}
	if frame.LapNumber != math.MaxInt32 {
		t.Fatalf("expected Lap clamped to math.MaxInt32, got %d", frame.LapNumber)
	}
	if frame.FixedSetup == nil || !*frame.FixedSetup {
		t.Fatalf("expected IsFixedSetup=1 to set FixedSetup=true, got %v", frame.FixedSetup)
	}
	if frame.CarSlug != "ferrari_296_gt3" {
		t.Fatalf("expected deterministic lowest CarIdx=2 fallback, got %q", frame.CarSlug)
	}
}
