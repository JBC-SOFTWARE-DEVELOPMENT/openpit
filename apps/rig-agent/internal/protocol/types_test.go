// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package protocol_test

import (
	"encoding/json"
	"testing"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

func TestSimIDConstants(t *testing.T) {
	want := []protocol.SimID{"ac", "acc", "iracing", "ams2", "rf2", "lmu", "ac-evo"}
	if len(protocol.AllSimIDs) != len(want) {
		t.Fatalf("got %d sim IDs, want %d", len(protocol.AllSimIDs), len(want))
	}
	for i, id := range want {
		if protocol.AllSimIDs[i] != id {
			t.Fatalf("AllSimIDs[%d] = %q, want %q", i, protocol.AllSimIDs[i], id)
		}
	}
}

func TestTelemetryFrameJSONWireNames(t *testing.T) {
	last := float64(109250)
	best := float64(108200)
	fixed := true
	frame := protocol.TelemetryFrame{
		RigID:               "rig-1",
		Sim:                 protocol.SimAC,
		TimestampMs:         1700000000000,
		TrackSlug:           "monza",
		CarSlug:             "gt3_car",
		SpeedKmh:            215.4,
		RPM:                 7800,
		Gear:                5,
		Throttle:            0.95,
		Brake:               0,
		Steer:               -0.12,
		LapNumber:           3,
		CurrentLapMs:        45123,
		LastLapMs:           &last,
		BestLapMs:           &best,
		SectorIndex:         1,
		NormalizedSplinePos: 0.42,
		WorldX:              120.5,
		WorldZ:              -33.2,
		IsValidLap:          true,
		InPit:               false,
		Flags:               []string{"green"},
		FixedSetup:          &fixed,
		AssistsUsed:         []string{"abs"},
	}

	raw, err := json.Marshal(frame)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}

	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("unmarshal map: %v", err)
	}

	requiredKeys := []string{
		"rigId", "sim", "timestampMs", "trackSlug", "carSlug",
		"speedKmh", "rpm", "gear", "throttle", "brake", "steer",
		"lapNumber", "currentLapMs", "lastLapMs", "bestLapMs",
		"sectorIndex", "normalizedSplinePos", "worldX", "worldZ",
		"isValidLap", "inPit", "flags", "fixedSetup", "assistsUsed",
	}
	for _, k := range requiredKeys {
		if _, ok := m[k]; !ok {
			t.Errorf("missing JSON key %q in %s", k, string(raw))
		}
	}

	var roundTrip protocol.TelemetryFrame
	if err := json.Unmarshal(raw, &roundTrip); err != nil {
		t.Fatalf("round-trip unmarshal: %v", err)
	}
	if roundTrip.RigID != frame.RigID || roundTrip.Sim != frame.Sim || roundTrip.SpeedKmh != frame.SpeedKmh {
		t.Fatalf("round-trip mismatch: got %+v, want %+v", roundTrip, frame)
	}
	if roundTrip.LastLapMs == nil || *roundTrip.LastLapMs != last {
		t.Fatalf("lastLapMs mismatch: got %v", roundTrip.LastLapMs)
	}
	if roundTrip.BestLapMs == nil || *roundTrip.BestLapMs != best {
		t.Fatalf("bestLapMs mismatch: got %v", roundTrip.BestLapMs)
	}
	if roundTrip.FixedSetup == nil || !*roundTrip.FixedSetup {
		t.Fatalf("fixedSetup mismatch: got %v", roundTrip.FixedSetup)
	}
}

func TestRigToServerMessageSerialization(t *testing.T) {
	sessionID := "sess-1"
	activeSim := protocol.SimAC
	msgs := []struct {
		wantType string
		payload  any
	}{
		{"rig.hello", protocol.NewRigHello("rig-1", "0.1.0", "rig-pc-1", "windows", []protocol.SimID{protocol.SimAC})},
		{"rig.heartbeat", protocol.NewRigHeartbeat("rig-1", protocol.RigStatusIdle, &activeSim, 1000)},
		{"rig.check", protocol.NewRigCheck("rig-1", protocol.RigCheckResult{
			RigID:     "rig-1",
			Status:    protocol.RigCheckReady,
			CheckedAt: "2026-12-30T01:00:00.000Z",
			Items:     []protocol.RigCheckItem{{Name: "wheel", Status: "ok", Message: "Connected"}},
		})},
		{"rig.telemetry", protocol.NewRigTelemetry("rig-1", protocol.TelemetryFrame{
			RigID: "rig-1", Sim: protocol.SimAC, TimestampMs: 1000,
			TrackSlug: "monza", CarSlug: "gt3_car", Flags: []string{},
		})},
		{"rig.lap_completed", protocol.NewRigLapCompleted("rig-1", &sessionID, protocol.Lap{
			ID: "lap-1", SessionID: "sess-1", RigID: "rig-1", Sim: protocol.SimAC,
			TrackSlug: "monza", CarSlug: "gt3_car", LapNumber: 1, LapTimeMs: 110000,
			SectorTimesMs: []int{35000, 40000, 35000}, IsValid: true, AssistsUsed: []string{},
			Version: 1, RecordedAt: "2026-12-30T01:00:00.000Z",
		})},
		{"rig.incident", protocol.NewRigIncident("rig-1", protocol.IncidentEvent{
			RigID: "rig-1", Sim: protocol.SimAC, Type: "collision", Severity: "minor", TimestampMs: 2000,
		})},
		{"rig.session_state", protocol.NewRigSessionState("rig-1", &sessionID, protocol.RigStatusRunning, &activeSim, "started", 3000)},
		{"rig.input_nav", protocol.NewRigInputNav("rig-1", "confirm", "wheel", 4000)},
	}

	for _, tc := range msgs {
		raw, err := json.Marshal(tc.payload)
		if err != nil {
			t.Fatalf("%s marshal: %v", tc.wantType, err)
		}
		var m map[string]any
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Fatalf("%s unmarshal: %v", tc.wantType, err)
		}
		if m["type"] != tc.wantType {
			t.Errorf("got type %v, want %q", m["type"], tc.wantType)
		}
		if m["rigId"] != "rig-1" {
			t.Errorf("got rigId %v, want rig-1", m["rigId"])
		}
	}
}

func TestDecodeServerToRigMessageAllVariants(t *testing.T) {
	cases := []struct {
		name     string
		jsonBody string
		check    func(t *testing.T, msg *protocol.ServerToRigMessage)
	}{
		{
			name:     "server.welcome",
			jsonBody: `{"type":"server.welcome","rigId":"rig-1","serverVersion":"0.1.0","launcherPolicy":"walkup_presets","serverTimeMs":1234}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.Welcome == nil || msg.Welcome.LauncherPolicy != protocol.LauncherWalkupPresets || msg.Welcome.ServerTimeMs != 1234 {
					t.Fatalf("unexpected welcome: %+v", msg.Welcome)
				}
			},
		},
		{
			name:     "rig.launch",
			jsonBody: `{"type":"rig.launch","sessionId":"sess-1","sim":"ac","trackSlug":"monza","carSlug":"gt3_car","sessionMode":"hotlap","durationMinutes":15,"fixedSetup":true,"assistsAllowed":false,"trafficConfig":{"enabled":true,"lives":3,"nearMissDistanceMeters":2.8,"minSpeedKmh":80,"nearMissCooldownMs":1500,"comboDecayMs":4000,"density":"high"}}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.Launch == nil || msg.Launch.SessionID != "sess-1" || msg.Launch.Sim != protocol.SimAC || msg.Launch.DurationMinutes != 15 {
					t.Fatalf("unexpected launch: %+v", msg.Launch)
				}
				if msg.Launch.TrafficConfig == nil || msg.Launch.TrafficConfig.Density != "high" {
					t.Fatalf("unexpected trafficConfig: %+v", msg.Launch.TrafficConfig)
				}
			},
		},
		{
			name:     "rig.start_clock",
			jsonBody: `{"type":"rig.start_clock","sessionId":"sess-1","clockStartedAt":"2026-12-30T01:00:00Z","clockEndsAt":"2026-12-30T01:15:00Z"}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.StartClock == nil || msg.StartClock.ClockEndsAt != "2026-12-30T01:15:00Z" {
					t.Fatalf("unexpected start_clock: %+v", msg.StartClock)
				}
			},
		},
		{
			name:     "rig.extend_time",
			jsonBody: `{"type":"rig.extend_time","sessionId":"sess-1","addSeconds":300,"clockEndsAt":"2026-12-30T01:20:00Z"}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.ExtendTime == nil || msg.ExtendTime.AddSeconds != 300 {
					t.Fatalf("unexpected extend_time: %+v", msg.ExtendTime)
				}
			},
		},
		{
			name:     "rig.pause",
			jsonBody: `{"type":"rig.pause","sessionId":"sess-1","reason":"hardware check"}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.Pause == nil || msg.Pause.Reason != "hardware check" {
					t.Fatalf("unexpected pause: %+v", msg.Pause)
				}
			},
		},
		{
			name:     "rig.resume",
			jsonBody: `{"type":"rig.resume","sessionId":"sess-1","clockEndsAt":"2026-12-30T01:22:00Z"}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.Resume == nil || msg.Resume.ClockEndsAt != "2026-12-30T01:22:00Z" {
					t.Fatalf("unexpected resume: %+v", msg.Resume)
				}
			},
		},
		{
			name:     "rig.end_session",
			jsonBody: `{"type":"rig.end_session","sessionId":"sess-1","reason":"time expired","showScoreCard":true,"summary":{"bestLapMs":108000}}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.EndSession == nil || !msg.EndSession.ShowScoreCard || msg.EndSession.Summary["bestLapMs"] != float64(108000) {
					t.Fatalf("unexpected end_session: %+v", msg.EndSession)
				}
			},
		},
		{
			name:     "rig.run_check",
			jsonBody: `{"type":"rig.run_check","requestId":"req-1"}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.RunCheck == nil || msg.RunCheck.RequestID != "req-1" {
					t.Fatalf("unexpected run_check: %+v", msg.RunCheck)
				}
			},
		},
		{
			name:     "rig.message",
			jsonBody: `{"type":"rig.message","text":"Pit now","level":"warning","durationMs":4000}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.Message == nil || msg.Message.Level != "warning" || msg.Message.DurationMs != 4000 {
					t.Fatalf("unexpected message: %+v", msg.Message)
				}
			},
		},
		{
			name:     "rig.demo_control",
			jsonBody: `{"type":"rig.demo_control","action":"start","sim":"acc","trackSlug":"spa"}`,
			check: func(t *testing.T, msg *protocol.ServerToRigMessage) {
				if msg.DemoControl == nil || msg.DemoControl.Action != "start" || msg.DemoControl.Sim != protocol.SimACC {
					t.Fatalf("unexpected demo_control: %+v", msg.DemoControl)
				}
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			msg, err := protocol.DecodeServerToRigMessage([]byte(tc.jsonBody))
			if err != nil {
				t.Fatalf("decode failed: %v", err)
			}
			if msg.Type != tc.name {
				t.Fatalf("got type %q, want %q", msg.Type, tc.name)
			}
			tc.check(t, msg)
		})
	}

	if _, err := protocol.DecodeServerToRigMessage([]byte(`{"type":"rig.unknown"}`)); err == nil {
		t.Fatal("expected error for unknown message type")
	}
	if _, err := protocol.DecodeServerToRigMessage([]byte(`{invalid`)); err == nil {
		t.Fatal("expected error for malformed JSON")
	}
}
