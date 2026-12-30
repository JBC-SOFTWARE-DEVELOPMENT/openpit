// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package common_test

import (
	"encoding/binary"
	"math"
	"testing"
	"unicode/utf16"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/common"
)

func TestSafeLittleEndianReaders(t *testing.T) {
	buf := make([]byte, 32)
	binary.LittleEndian.PutUint32(buf[0:4], math.Float32bits(123.5))
	binary.LittleEndian.PutUint64(buf[4:12], math.Float64bits(-42.25))
	binary.LittleEndian.PutUint32(buf[12:16], uint32(0xFFFFFFFE)) // -2 as int32
	binary.LittleEndian.PutUint32(buf[16:20], 987654)
	binary.LittleEndian.PutUint16(buf[20:22], 512)
	buf[22] = 7

	if v, ok := common.ReadF32(buf, 0); !ok || v != 123.5 {
		t.Fatalf("ReadF32 = %v, %v", v, ok)
	}
	if v, ok := common.ReadF64(buf, 4); !ok || v != -42.25 {
		t.Fatalf("ReadF64 = %v, %v", v, ok)
	}
	if v, ok := common.ReadI32(buf, 12); !ok || v != -2 {
		t.Fatalf("ReadI32 = %v, %v", v, ok)
	}
	if v, ok := common.ReadU32(buf, 16); !ok || v != 987654 {
		t.Fatalf("ReadU32 = %v, %v", v, ok)
	}
	if v, ok := common.ReadU16(buf, 20); !ok || v != 512 {
		t.Fatalf("ReadU16 = %v, %v", v, ok)
	}
	if v, ok := common.ReadU8(buf, 22); !ok || v != 7 {
		t.Fatalf("ReadU8 = %v, %v", v, ok)
	}

	// Out-of-bounds and negative offsets must return ok=false without panicking.
	if _, ok := common.ReadF32(buf, 30); ok {
		t.Fatal("expected OOB ReadF32 failure")
	}
	if _, ok := common.ReadF64(buf, 28); ok {
		t.Fatal("expected OOB ReadF64 failure")
	}
	if _, ok := common.ReadI32(buf, -1); ok {
		t.Fatal("expected negative offset ReadI32 failure")
	}
	if _, ok := common.ReadU16(buf, 31); ok {
		t.Fatal("expected OOB ReadU16 failure")
	}
	if _, ok := common.ReadU8(buf, 32); ok {
		t.Fatal("expected OOB ReadU8 failure")
	}
}

func TestStringAndClampHelpers(t *testing.T) {
	u16 := utf16.Encode([]rune("Monza GP"))
	rawU16 := make([]byte, 32)
	for i, r := range u16 {
		binary.LittleEndian.PutUint16(rawU16[i*2:i*2+2], r)
	}
	// Trailing garbage after null terminator must be ignored.
	binary.LittleEndian.PutUint16(rawU16[20:22], 'X')
	if got := common.ReadUTF16Z(rawU16, 0, 32); got != "Monza GP" {
		t.Fatalf("ReadUTF16Z = %q, want Monza GP", got)
	}
	if got := common.ReadUTF16Z(rawU16, 100, 10); got != "" {
		t.Fatalf("OOB ReadUTF16Z = %q, want empty", got)
	}

	ascii := append([]byte("Spa-Francorchamps\x00garbage"), 0)
	if got := common.ReadASCIIZ(ascii, 0, len(ascii)); got != "Spa-Francorchamps" {
		t.Fatalf("ReadASCIIZ = %q, want Spa-Francorchamps", got)
	}
	if got := common.ReadASCIIZ(ascii, -5, 10); got != "" {
		t.Fatalf("neg offset ReadASCIIZ = %q, want empty", got)
	}

	if got := common.Clamp01(1.5); got != 1 {
		t.Fatalf("Clamp01(1.5) = %v", got)
	}
	if got := common.Clamp01(-0.2); got != 0 {
		t.Fatalf("Clamp01(-0.2) = %v", got)
	}
	if got := common.Clamp01(math.NaN()); got != 0 {
		t.Fatalf("Clamp01(NaN) = %v", got)
	}
	if got := common.ClampNeg1Pos1(-2.5); got != -1 {
		t.Fatalf("ClampNeg1Pos1(-2.5) = %v", got)
	}
	if got := common.ClampNeg1Pos1(2.5); got != 1 {
		t.Fatalf("ClampNeg1Pos1(2.5) = %v", got)
	}
	if got := common.ClampNeg1Pos1(math.NaN()); got != 0 {
		t.Fatalf("ClampNeg1Pos1(NaN) = %v", got)
	}
	if got := common.Slugify("Autodromo Nazionale Monza!"); got != "autodromo_nazionale_monza" {
		t.Fatalf("Slugify = %q", got)
	}
	if got := common.Slugify("   "); got != "unknown" {
		t.Fatalf("Slugify empty = %q", got)
	}
}
