// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package demo

import (
	"encoding/json"
	"math"
	"testing"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

func TestGeneratorDeterministicLapCompletionAndValidProtocolJSON(t *testing.T) {
	gen := New(Config{
		RigID:       "rig-demo-1",
		Sim:         protocol.SimAC,
		TrackSlug:   "monza",
		CarSlug:     "ks_ferrari_488_gt3",
		SessionID:   "demo-sess-1",
		TargetLapMs: 10000, // 10s fast lap for test determinism
	})

	dt := 100 * time.Millisecond
	nowMs := int64(1700000000000)

	var completed []*protocol.Lap
	minX, maxX := math.Inf(1), math.Inf(-1)
	minSpeed, maxSpeed := math.Inf(1), math.Inf(-1)

	for i := 0; i < 120; i++ {
		frame, lap := gen.Step(dt, nowMs)
		nowMs += dt.Milliseconds()

		// Frame constraints matching @openpit/protocol TelemetryFrameSchema.
		if frame.RigID != "rig-demo-1" || frame.Sim != protocol.SimAC {
			t.Fatalf("unexpected frame ids: %+v", frame)
		}
		if frame.NormalizedSplinePos < 0 || frame.NormalizedSplinePos > 1 {
			t.Fatalf("NormalizedSplinePos out of bounds: %v", frame.NormalizedSplinePos)
		}
		if frame.Throttle < 0 || frame.Throttle > 1 || frame.Brake < 0 || frame.Brake > 1 {
			t.Fatalf("pedals out of bounds: throttle=%v brake=%v", frame.Throttle, frame.Brake)
		}
		if frame.Steer < -1 || frame.Steer > 1 {
			t.Fatalf("steer out of bounds: %v", frame.Steer)
		}
		if frame.RPM < 0 || frame.SpeedKmh < 0 || frame.CurrentLapMs < 0 {
			t.Fatalf("negative telemetry values: %+v", frame)
		}
		if frame.Flags == nil {
			t.Fatal("Flags must be non-nil slice")
		}
		if _, err := json.Marshal(protocol.NewRigTelemetry("rig-demo-1", frame)); err != nil {
			t.Fatalf("json.Marshal telemetry failed: %v", err)
		}
		if frame.WorldX < minX {
			minX = frame.WorldX
		}
		if frame.WorldX > maxX {
			maxX = frame.WorldX
		}
		if frame.SpeedKmh < minSpeed {
			minSpeed = frame.SpeedKmh
		}
		if frame.SpeedKmh > maxSpeed {
			maxSpeed = frame.SpeedKmh
		}

		if lap != nil {
			completed = append(completed, lap)
		}
	}

	if maxX-minX < 200 {
		t.Fatalf("expected Monza coordinate sweep, got [%v, %v]", minX, maxX)
	}
	if maxSpeed-minSpeed < 80 {
		t.Fatalf("expected realistic speed variation, got [%v, %v]", minSpeed, maxSpeed)
	}
	if len(completed) != 1 {
		t.Fatalf("expected exactly 1 completed lap in 12s of 10s lap target, got %d", len(completed))
	}

	lap := completed[0]
	if lap.SessionID != "demo-sess-1" || lap.RigID != "rig-demo-1" || lap.LapNumber != 1 {
		t.Fatalf("unexpected lap metadata: %+v", lap)
	}
	if lap.LapTimeMs <= 0 || len(lap.SectorTimesMs) != 3 {
		t.Fatalf("invalid lap times: lap=%d sectors=%v", lap.LapTimeMs, lap.SectorTimesMs)
	}
	sumSectors := 0
	for _, s := range lap.SectorTimesMs {
		if s <= 0 {
			t.Fatalf("sector time must be positive: %v", lap.SectorTimesMs)
		}
		sumSectors += s
	}
	if sumSectors != lap.LapTimeMs {
		t.Fatalf("sector times sum %d != lapTimeMs %d", sumSectors, lap.LapTimeMs)
	}
	if _, err := time.Parse(time.RFC3339, lap.RecordedAt); err != nil {
		t.Fatalf("RecordedAt not RFC3339: %q", lap.RecordedAt)
	}
	sid := lap.SessionID
	raw, err := json.Marshal(protocol.NewRigLapCompleted("rig-demo-1", &sid, *lap))
	if err != nil {
		t.Fatalf("json.Marshal lap failed: %v", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("json.Unmarshal lap failed: %v", err)
	}
	if decoded["type"] != "rig.lap_completed" {
		t.Fatalf("type = %v, want rig.lap_completed", decoded["type"])
	}

	// Verify determinism across Reset.
	gen.Reset()
	f1, _ := gen.Step(dt, 1700000000000)
	gen2 := New(Config{
		RigID:       "rig-demo-1",
		Sim:         protocol.SimAC,
		TrackSlug:   "monza",
		CarSlug:     "ks_ferrari_488_gt3",
		SessionID:   "demo-sess-1",
		TargetLapMs: 10000,
	})
	f2, _ := gen2.Step(dt, 1700000000000)
	if f1.SpeedKmh != f2.SpeedKmh || f1.WorldX != f2.WorldX || f1.WorldZ != f2.WorldZ || f1.NormalizedSplinePos != f2.NormalizedSplinePos {
		t.Fatalf("generator not deterministic after Reset: %+v vs %+v", f1, f2)
	}
}
