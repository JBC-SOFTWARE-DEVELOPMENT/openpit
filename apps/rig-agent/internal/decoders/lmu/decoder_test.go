// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package lmu_test

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/lmu"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/rf2"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

func TestLMUDecodeFromREST(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/rest/watch/standings":
			_, _ = w.Write([]byte(`[
				{"driverName":"AI","vehicleName":"Ferrari 499P","player":false,"lapsCompleted":2},
				{"driverName":"Player","vehicleName":"Porsche 963","player":true,"inPits":false,"lapsCompleted":4,"lapDistance":0.45,"sector":2,"bestLapTime":204.5,"lastLapTime":205.2,"currentLapTime":88.1,"rpm":7400,"gear":6,"throttle":1.0,"brake":0.0,"steering":-0.05,"carVelocity":{"x":0,"y":0,"z":75.0},"carPosition":{"x":12.5,"y":1.0,"z":-44.0},"isValidLap":true}
			]`))
		case "/rest/watch/sessionInfo":
			_, _ = w.Write([]byte(`{"trackName":"Le Mans","maximumLaps":10}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	dec := lmu.NewDecoder(shm.NewSnapshotReader(), srv.URL)
	frame, err := dec.Decode("rig-6", 12000)
	if err != nil {
		t.Fatalf("Decode error: %v", err)
	}
	if frame.Sim != protocol.SimLMU {
		t.Fatalf("sim = %q, want lmu", frame.Sim)
	}
	if frame.TrackSlug != "le_mans" || frame.CarSlug != "porsche_963" {
		t.Fatalf("track/car = %q/%q", frame.TrackSlug, frame.CarSlug)
	}
	if math.Abs(frame.SpeedKmh-270.0) > 1e-4 || frame.RPM != 7400 || frame.Gear != 6 {
		t.Fatalf("speed/rpm/gear = %v/%v/%d", frame.SpeedKmh, frame.RPM, frame.Gear)
	}
	if frame.CurrentLapMs != 88100 || frame.BestLapMs == nil || *frame.BestLapMs != 204500 {
		t.Fatalf("lap times = %v / %v", frame.CurrentLapMs, frame.BestLapMs)
	}
	if math.Abs(frame.NormalizedSplinePos-0.45) > 1e-4 {
		t.Fatalf("spline = %v", frame.NormalizedSplinePos)
	}
}

func TestLMUFallsBackToRF2SHMWhenRESTUnavailable(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer srv.Close()

	tel := make([]byte, rf2.MinTelemetrySize)
	binary.LittleEndian.PutUint32(tel[0:4], 1)
	binary.LittleEndian.PutUint32(tel[4:8], 1)
	binary.LittleEndian.PutUint32(tel[12:16], 1)
	copy(tel[16+32:16+96], "Toyota GR010")
	copy(tel[16+96:16+160], "Spa")
	binary.LittleEndian.PutUint64(tel[16+184:16+192], math.Float64bits(50.0)) // 180 km/h
	binary.LittleEndian.PutUint32(tel[16+352:16+356], 4)

	mem := shm.NewSnapshotReader()
	mem.Set("$rFactor2SMMP_Telemetry$", tel)

	frame, err := lmu.NewDecoder(mem, srv.URL).Decode("rig-6", 13000)
	if err != nil {
		t.Fatalf("fallback failed: %v", err)
	}
	if frame.Sim != protocol.SimLMU {
		t.Fatalf("expected sim=lmu on fallback, got %q", frame.Sim)
	}
	if math.Abs(frame.SpeedKmh-180.0) > 1e-4 || frame.CarSlug != "toyota_gr010" {
		t.Fatalf("unexpected fallback frame: %+v", frame)
	}
	found := false
	for _, f := range frame.Flags {
		if f == "rf2_shm_fallback" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected rf2_shm_fallback flag in %v", frame.Flags)
	}
}

func TestLMUOverflowAndErrorFallbacks(t *testing.T) {
	huge := math.MaxFloat64 / 2
	srvOverflow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/rest/watch/standings" {
			_, _ = fmt.Fprintf(w, `[{"driverName":"P","vehicleName":"Car","player":true,"carVelocity":{"x":%e,"y":0,"z":0},"currentLapTime":%e,"lastLapTime":%e,"bestLapTime":%e}]`, huge, huge, huge, huge)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srvOverflow.Close()

	frame, err := lmu.NewDecoder(shm.NewSnapshotReader(), srvOverflow.URL).Decode("rig-6", 14000)
	if err != nil {
		t.Fatalf("overflow decode error: %v", err)
	}
	if _, err := json.Marshal(frame); err != nil {
		t.Fatalf("json.Marshal failed on overflow frame: %v", err)
	}
	if frame.SpeedKmh != 0 || frame.CurrentLapMs != 0 || frame.LastLapMs != nil || frame.BestLapMs != nil {
		t.Fatalf("expected non-finite fields sanitized, got %+v", frame)
	}

	for _, tc := range []struct {
		name string
		body string
	}{
		{"empty standings", `[]`},
		{"malformed json", `{not-json`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			mem := shm.NewSnapshotReader()
			mem.Set("$rFactor2SMMP_Telemetry$", make([]byte, 8)) // truncated rF2 fallback
			if _, err := lmu.NewDecoder(mem, srv.URL).Decode("rig-6", 14000); err == nil {
				t.Fatalf("expected error for %s with truncated fallback", tc.name)
			}
		})
	}
}
