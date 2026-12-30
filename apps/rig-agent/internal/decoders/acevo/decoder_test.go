// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package acevo_test

import (
	"encoding/binary"
	"errors"
	"math"
	"testing"
	"unicode/utf16"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/acevo"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

func makeACEvoFixtures() (p, g, s []byte) {
	p = make([]byte, acevo.MinPhysicsSize)
	binary.LittleEndian.PutUint32(p[0:4], acevo.ExpectedMagic)
	binary.LittleEndian.PutUint32(p[4:8], acevo.ExpectedSchemaVersion)
	binary.LittleEndian.PutUint32(p[8:12], 5)
	binary.LittleEndian.PutUint32(p[12:16], math.Float32bits(0.75))
	binary.LittleEndian.PutUint32(p[16:20], math.Float32bits(0.1))
	binary.LittleEndian.PutUint32(p[20:24], 4) // gear 4 => 3rd gear
	binary.LittleEndian.PutUint32(p[24:28], 6900)
	binary.LittleEndian.PutUint32(p[28:32], math.Float32bits(0.2))
	binary.LittleEndian.PutUint32(p[32:36], math.Float32bits(172.5))

	g = make([]byte, acevo.MinGraphicsSize)
	binary.LittleEndian.PutUint32(g[0:4], acevo.ExpectedMagic)
	binary.LittleEndian.PutUint32(g[4:8], acevo.ExpectedSchemaVersion)
	binary.LittleEndian.PutUint32(g[8:12], 5)
	binary.LittleEndian.PutUint32(g[12:16], 2) // LIVE
	binary.LittleEndian.PutUint32(g[16:20], 2) // laps
	binary.LittleEndian.PutUint32(g[20:24], 31000)
	binary.LittleEndian.PutUint32(g[24:28], 112000)
	binary.LittleEndian.PutUint32(g[28:32], 111000)
	binary.LittleEndian.PutUint32(g[32:36], math.Float32bits(0.33))
	binary.LittleEndian.PutUint32(g[36:40], 1)
	binary.LittleEndian.PutUint32(g[40:44], 0)
	binary.LittleEndian.PutUint32(g[44:48], 0)
	binary.LittleEndian.PutUint32(g[48:52], math.Float32bits(15.0))
	binary.LittleEndian.PutUint32(g[52:56], math.Float32bits(-25.0))
	binary.LittleEndian.PutUint32(g[56:60], math.Float32bits(0.0))

	s = make([]byte, acevo.MinStaticSize)
	binary.LittleEndian.PutUint32(s[0:4], acevo.ExpectedMagic)
	binary.LittleEndian.PutUint32(s[4:8], acevo.ExpectedSchemaVersion)
	for i, ch := range utf16.Encode([]rune("Alfa Romeo Giulia GTAm")) {
		binary.LittleEndian.PutUint16(s[8+i*2:10+i*2], ch)
	}
	for i, ch := range utf16.Encode([]rune("Imola")) {
		binary.LittleEndian.PutUint16(s[74+i*2:76+i*2], ch)
	}
	binary.LittleEndian.PutUint32(s[140:144], 3)
	return p, g, s
}

func TestACEvoDecodeValidExperimentalFrame(t *testing.T) {
	mem := shm.NewSnapshotReader()
	p, g, s := makeACEvoFixtures()
	mem.Set("Local\\acevo_pmf_physics", p)
	mem.Set("Local\\acevo_pmf_graphics", g)
	mem.Set("Local\\acevo_pmf_static", s)

	dec := acevo.NewDecoder(mem)
	if !dec.Experimental() {
		t.Fatal("AC EVO decoder must report Experimental() == true")
	}
	frame, err := dec.Decode("rig-7", 14000)
	if err != nil {
		t.Fatalf("Decode error: %v", err)
	}
	if frame.Sim != protocol.SimACEvo || frame.TrackSlug != "imola" || frame.CarSlug != "alfa_romeo_giulia_gtam" {
		t.Fatalf("unexpected frame metadata: %+v", frame)
	}
	if frame.SpeedKmh != 172.5 || frame.Gear != 3 || frame.RPM != 6900 {
		t.Fatalf("unexpected telemetry: %+v", frame)
	}
	foundExp := false
	for _, f := range frame.Flags {
		if f == "experimental" {
			foundExp = true
		}
	}
	if !foundExp {
		t.Fatalf("expected experimental flag in %v", frame.Flags)
	}
}

func TestACEvoSchemaMismatchGuards(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(p, g, s []byte) ([]byte, []byte, []byte)
	}{
		{"wrong magic", func(p, g, s []byte) ([]byte, []byte, []byte) {
			binary.LittleEndian.PutUint32(p[0:4], 0xDEADBEEF)
			return p, g, s
		}},
		{"wrong version", func(p, g, s []byte) ([]byte, []byte, []byte) {
			binary.LittleEndian.PutUint32(g[4:8], acevo.ExpectedSchemaVersion+1)
			return p, g, s
		}},
		{"truncated physics", func(p, g, s []byte) ([]byte, []byte, []byte) {
			return p[:12], g, s
		}},
		{"nan speed", func(p, g, s []byte) ([]byte, []byte, []byte) {
			binary.LittleEndian.PutUint32(p[32:36], math.Float32bits(float32(math.NaN())))
			return p, g, s
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mem := shm.NewSnapshotReader()
			p, g, s := tc.mutate(makeACEvoFixtures())
			mem.Set("Local\\acevo_pmf_physics", p)
			mem.Set("Local\\acevo_pmf_graphics", g)
			mem.Set("Local\\acevo_pmf_static", s)

			if _, err := acevo.NewDecoder(mem).Decode("rig-7", 15000); !errors.Is(err, acevo.ErrSchemaMismatch) {
				t.Fatalf("got err=%v, want ErrSchemaMismatch", err)
			}
		})
	}
}
