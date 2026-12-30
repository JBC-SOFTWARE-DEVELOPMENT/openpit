// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package common

import (
	"encoding/binary"
	"math"
	"strings"
	"unicode"
	"unicode/utf16"
)

func inBounds(b []byte, off, size int) bool {
	return off >= 0 && size >= 0 && off <= len(b) && size <= len(b)-off
}

// ReadF32 safely reads a little-endian float32 at off.
func ReadF32(b []byte, off int) (float32, bool) {
	if !inBounds(b, off, 4) {
		return 0, false
	}
	return math.Float32frombits(binary.LittleEndian.Uint32(b[off : off+4])), true
}

// ReadF64 safely reads a little-endian float64 at off.
func ReadF64(b []byte, off int) (float64, bool) {
	if !inBounds(b, off, 8) {
		return 0, false
	}
	return math.Float64frombits(binary.LittleEndian.Uint64(b[off : off+8])), true
}

// ReadI32 safely reads a little-endian int32 at off.
func ReadI32(b []byte, off int) (int32, bool) {
	if !inBounds(b, off, 4) {
		return 0, false
	}
	return int32(binary.LittleEndian.Uint32(b[off : off+4])), true
}

// ReadU32 safely reads a little-endian uint32 at off.
func ReadU32(b []byte, off int) (uint32, bool) {
	if !inBounds(b, off, 4) {
		return 0, false
	}
	return binary.LittleEndian.Uint32(b[off : off+4]), true
}

// ReadI16 safely reads a little-endian int16 at off.
func ReadI16(b []byte, off int) (int16, bool) {
	if !inBounds(b, off, 2) {
		return 0, false
	}
	return int16(binary.LittleEndian.Uint16(b[off : off+2])), true
}

// ReadU16 safely reads a little-endian uint16 at off.
func ReadU16(b []byte, off int) (uint16, bool) {
	if !inBounds(b, off, 2) {
		return 0, false
	}
	return binary.LittleEndian.Uint16(b[off : off+2]), true
}

// ReadU8 safely reads a single byte at off.
func ReadU8(b []byte, off int) (uint8, bool) {
	if !inBounds(b, off, 1) {
		return 0, false
	}
	return b[off], true
}

// ReadUTF16Z reads a null-terminated UTF-16LE string from b[off : off+byteLen].
func ReadUTF16Z(b []byte, off, byteLen int) string {
	if off < 0 || byteLen <= 0 || off >= len(b) {
		return ""
	}
	end := off + byteLen
	if end > len(b) || end < off {
		end = len(b)
	}
	slice := b[off:end]
	units := make([]uint16, 0, len(slice)/2)
	for i := 0; i+1 < len(slice); i += 2 {
		u := binary.LittleEndian.Uint16(slice[i : i+2])
		if u == 0 {
			break
		}
		units = append(units, u)
	}
	return strings.TrimSpace(string(utf16.Decode(units)))
}

// ReadASCIIZ reads a null-terminated ASCII/UTF-8 string from b[off : off+maxLen].
func ReadASCIIZ(b []byte, off, maxLen int) string {
	if off < 0 || maxLen <= 0 || off >= len(b) {
		return ""
	}
	end := off + maxLen
	if end > len(b) || end < off {
		end = len(b)
	}
	slice := b[off:end]
	for i, c := range slice {
		if c == 0 {
			return strings.TrimSpace(string(slice[:i]))
		}
	}
	return strings.TrimSpace(string(slice))
}

// IsFinite reports whether v is neither NaN nor Inf.
func IsFinite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}

// FiniteOrZero returns v when finite, otherwise 0.
func FiniteOrZero(v float64) float64 {
	if !IsFinite(v) {
		return 0
	}
	return v
}

// Clamp01 clamps v into [0, 1], mapping NaN to 0.
func Clamp01(v float64) float64 {
	if math.IsNaN(v) || v <= 0 {
		return 0
	}
	if v >= 1 || math.IsInf(v, 1) {
		return 1
	}
	return v
}

// ClampNeg1Pos1 clamps v into [-1, 1], mapping NaN to 0.
func ClampNeg1Pos1(v float64) float64 {
	if math.IsNaN(v) {
		return 0
	}
	if v <= -1 || math.IsInf(v, -1) {
		return -1
	}
	if v >= 1 || math.IsInf(v, 1) {
		return 1
	}
	return v
}

// Slugify converts a display name into a clean underscore-separated slug, defaulting to "unknown".
func Slugify(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	lastUnderscore := true
	for _, r := range strings.ToLower(strings.TrimSpace(s)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
			lastUnderscore = false
		} else if !lastUnderscore {
			b.WriteByte('_')
			lastUnderscore = true
		}
	}
	out := strings.Trim(b.String(), "_")
	if out == "" {
		return "unknown"
	}
	return out
}
