// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package iracing

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/common"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

const (
	// MemMapName is the public iRacing SDK memory-mapped file name.
	MemMapName = `Local\IRSDKMemMapFileName`

	headerSize    = 112
	varHeaderSize = 144
	varBufOffset  = 48
	varBufStride  = 16
	maxVars       = 2048
	maxBufLen     = 1 << 20
	maxReadSize   = 2 << 20

	typeChar     = 0
	typeBool     = 1
	typeInt      = 2
	typeBitField = 3
	typeFloat    = 4
	typeDouble   = 5
)

type varMeta struct {
	typ    int32
	offset int32
	count  int32
}

type sessionInfo struct {
	trackName  string
	carName    string
	fixedSetup *bool
}

// Decoder reads iRacing SDK memory-mapped telemetry and lightweight YAML session info.
type Decoder struct {
	mem shm.MemorySource
	mu  sync.Mutex
	buf []byte
}

// NewDecoder constructs an iRacing telemetry decoder backed by mem.
func NewDecoder(mem shm.MemorySource) *Decoder {
	return &Decoder{
		mem: mem,
		buf: make([]byte, maxReadSize),
	}
}

func (d *Decoder) SimID() protocol.SimID { return protocol.SimIRacing }
func (d *Decoder) Experimental() bool    { return false }
func (d *Decoder) OfflineCapable() bool  { return false }

// Decode reads Local\IRSDKMemMapFileName and produces a normalized TelemetryFrame.
func (d *Decoder) Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	n, err := shm.ReadWithFallback(d.mem, MemMapName, d.buf)
	if err != nil {
		return nil, fmt.Errorf("read iracing shm: %w", err)
	}
	return DecodeBuffer(d.buf[:n], rigID, nowMs)
}

// DecodeBuffer decodes a raw iRacing SDK shared memory snapshot safely.
func DecodeBuffer(data []byte, rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	if len(data) < headerSize {
		return nil, fmt.Errorf("iracing shm buffer too short: got %d, need at least %d", len(data), headerSize)
	}
	ver, _ := common.ReadI32(data, 0)
	if ver < 1 {
		return nil, fmt.Errorf("iracing invalid header version %d", ver)
	}
	status, _ := common.ReadI32(data, 4)
	sessionLen, _ := common.ReadI32(data, 16)
	sessionOff, _ := common.ReadI32(data, 20)
	numVars, _ := common.ReadI32(data, 24)
	varHdrOff, _ := common.ReadI32(data, 28)
	numBuf, _ := common.ReadI32(data, 32)
	bufLen, _ := common.ReadI32(data, 36)

	if numVars < 0 || numVars > maxVars {
		return nil, fmt.Errorf("iracing invalid numVars %d", numVars)
	}
	if numBuf < 1 || numBuf > 4 || bufLen <= 0 || bufLen > maxBufLen {
		return nil, fmt.Errorf("iracing invalid buffer descriptor numBuf=%d bufLen=%d", numBuf, bufLen)
	}

	varTableEnd := int64(varHdrOff) + int64(numVars)*varHeaderSize
	if varHdrOff < headerSize || varTableEnd > int64(len(data)) {
		return nil, fmt.Errorf("iracing var header table out of bounds: off=%d end=%d len=%d", varHdrOff, varTableEnd, len(data))
	}

	// Select the valid varBuf slot with the highest tickCount.
	bestTick := int32(-1)
	activeBufOff := -1
	for i := 0; i < int(numBuf); i++ {
		slot := varBufOffset + i*varBufStride
		tick, ok1 := common.ReadI32(data, slot)
		off, ok2 := common.ReadI32(data, slot+4)
		if !ok1 || !ok2 || off < 0 || int64(off)+int64(bufLen) > int64(len(data)) {
			continue
		}
		if tick >= bestTick {
			bestTick = tick
			activeBufOff = int(off)
		}
	}
	if activeBufOff < 0 {
		return nil, fmt.Errorf("iracing no valid varBuf slot within %d bytes", len(data))
	}
	sample := data[activeBufOff : activeBufOff+int(bufLen)]

	vars := make(map[string]varMeta, numVars)
	for i := 0; i < int(numVars); i++ {
		base := int(varHdrOff) + i*varHeaderSize
		typ, _ := common.ReadI32(data, base)
		off, _ := common.ReadI32(data, base+4)
		cnt, _ := common.ReadI32(data, base+8)
		name := common.ReadASCIIZ(data, base+16, 32)
		if name != "" {
			vars[name] = varMeta{typ: typ, offset: off, count: cnt}
		}
	}

	readNum := func(name string) (float64, bool) {
		m, ok := vars[name]
		if !ok || m.count < 1 {
			return 0, false
		}
		off := int(m.offset)
		switch m.typ {
		case typeChar:
			v, ok := common.ReadU8(sample, off)
			return float64(v), ok
		case typeBool:
			v, ok := common.ReadU8(sample, off)
			if !ok || v == 0 {
				return 0, ok
			}
			return 1, true
		case typeInt:
			v, ok := common.ReadI32(sample, off)
			return float64(v), ok
		case typeBitField:
			v, ok := common.ReadU32(sample, off)
			return float64(v), ok
		case typeFloat:
			v, ok := common.ReadF32(sample, off)
			return common.FiniteOrZero(float64(v)), ok
		case typeDouble:
			v, ok := common.ReadF64(sample, off)
			return common.FiniteOrZero(v), ok
		default:
			return 0, false
		}
	}

	speedMS, _ := readNum("Speed")
	rpm, _ := readNum("RPM")
	gear, _ := readNum("Gear")
	throttle, _ := readNum("Throttle")
	brake, _ := readNum("Brake")
	steerRad, _ := readNum("SteeringWheelAngle")
	steerMax, hasSteerMax := readNum("SteeringWheelAngleMax")
	if !hasSteerMax || steerMax <= 0 {
		steerMax = math.Pi
	}
	lapNum, _ := readNum("Lap")
	curLapSec, _ := readNum("LapCurrentLapTime")
	lastLapSec, _ := readNum("LapLastLapTime")
	bestLapSec, _ := readNum("LapBestLapTime")
	lapPct, _ := readNum("LapDistPct")
	onPit, _ := readNum("OnPitRoad")

	var info sessionInfo
	if sessionLen > 0 && sessionOff >= 0 && int64(sessionOff)+int64(sessionLen) <= int64(len(data)) {
		info = parseSessionYAML(string(data[sessionOff : int(sessionOff)+int(sessionLen)]))
	}

	flags := make([]string, 0, 1)
	if status&1 != 0 {
		flags = append(flags, "connected")
	}

	if !common.IsFinite(lapNum) || lapNum < 0 {
		lapNum = 0
	} else if lapNum > math.MaxInt32 {
		lapNum = math.MaxInt32
	}
	if !common.IsFinite(gear) {
		gear = 0
	} else if gear < math.MinInt32 {
		gear = math.MinInt32
	} else if gear > math.MaxInt32 {
		gear = math.MaxInt32
	}
	curLapMs := common.FiniteOrZero(curLapSec * 1000)
	if curLapMs < 0 {
		curLapMs = 0
	}
	if !common.IsFinite(rpm) || rpm < 0 {
		rpm = 0
	}

	frame := &protocol.TelemetryFrame{
		RigID:               rigID,
		Sim:                 protocol.SimIRacing,
		TimestampMs:         nowMs,
		TrackSlug:           common.Slugify(info.trackName),
		CarSlug:             common.Slugify(info.carName),
		SpeedKmh:            common.FiniteOrZero(speedMS * 3.6),
		RPM:                 rpm,
		Gear:                int(gear),
		Throttle:            common.Clamp01(throttle),
		Brake:               common.Clamp01(brake),
		Steer:               common.ClampNeg1Pos1(steerRad / steerMax),
		LapNumber:           int(lapNum),
		CurrentLapMs:        curLapMs,
		NormalizedSplinePos: common.Clamp01(lapPct),
		IsValidLap:          true,
		InPit:               onPit != 0,
		Flags:               flags,
		FixedSetup:          info.fixedSetup,
	}
	if lastLapSec > 0 {
		if ms := lastLapSec * 1000; common.IsFinite(ms) {
			frame.LastLapMs = &ms
		}
	}
	if bestLapSec > 0 {
		if ms := bestLapSec * 1000; common.IsFinite(ms) {
			frame.BestLapMs = &ms
		}
	}
	return frame, nil
}

// parseSessionYAML extracts TrackName/TrackDisplayName, player CarScreenName, and fixed-setup signals
// without requiring an external YAML parser dependency.
func parseSessionYAML(raw string) sessionInfo {
	var info sessionInfo
	section := ""
	inDrivers := false
	driverCarIdx := -1
	curCarIdx := -1
	carByIdx := make(map[int]string)

	var setupModified *bool
	var officialSetup *bool
	var setupName string

	lines := strings.Split(raw, "\n")
	for _, line := range lines {
		line = strings.TrimRight(line, "\r\x00")
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || trimmed == "---" || strings.HasPrefix(trimmed, "#") {
			continue
		}

		// Top-level section header (no leading whitespace).
		if !strings.HasPrefix(line, " ") && !strings.HasPrefix(line, "\t") && strings.HasSuffix(trimmed, ":") {
			section = strings.TrimSuffix(trimmed, ":")
			inDrivers = false
			curCarIdx = -1
			continue
		}

		if section == "WeekendInfo" {
			k, v, ok := splitKV(trimmed)
			if !ok {
				continue
			}
			switch k {
			case "TrackDisplayName":
				if v != "" {
					info.trackName = v
				}
			case "TrackName":
				if info.trackName == "" && v != "" {
					info.trackName = v
				}
			case "OfficialSetup":
				b := parseYAMLBool(v)
				officialSetup = &b
			case "FixedSetup", "IsFixedSetup":
				b := parseYAMLBool(v)
				info.fixedSetup = &b
			}
			continue
		}

		if section == "DriverInfo" {
			if trimmed == "Drivers:" {
				inDrivers = true
				continue
			}
			if inDrivers {
				if strings.HasPrefix(trimmed, "- ") {
					curCarIdx = -1
					trimmed = strings.TrimSpace(strings.TrimPrefix(trimmed, "- "))
				}
				k, v, ok := splitKV(trimmed)
				if !ok {
					continue
				}
				switch k {
				case "CarIdx":
					if id, err := strconv.Atoi(v); err == nil {
						curCarIdx = id
					}
				case "CarScreenName":
					if curCarIdx >= 0 && v != "" {
						carByIdx[curCarIdx] = v
					}
				case "CarPath":
					if curCarIdx >= 0 && carByIdx[curCarIdx] == "" && v != "" {
						carByIdx[curCarIdx] = v
					}
				}
				continue
			}

			k, v, ok := splitKV(trimmed)
			if !ok {
				continue
			}
			switch k {
			case "DriverCarIdx":
				if id, err := strconv.Atoi(v); err == nil {
					driverCarIdx = id
				}
			case "DriverSetupName", "CarSetupName":
				setupName = v
			case "DriverSetupIsModified":
				b := parseYAMLBool(v)
				setupModified = &b
			}
		}
	}

	if driverCarIdx >= 0 {
		info.carName = carByIdx[driverCarIdx]
	}
	if info.carName == "" && len(carByIdx) > 0 {
		minIdx := -1
		for idx := range carByIdx {
			if minIdx == -1 || idx < minIdx {
				minIdx = idx
			}
		}
		info.carName = carByIdx[minIdx]
	}
	if info.fixedSetup == nil {
		if setupModified != nil && !*setupModified {
			if (officialSetup != nil && *officialSetup) || strings.Contains(strings.ToLower(setupName), "fixed") {
				t := true
				info.fixedSetup = &t
			} else {
				f := false
				info.fixedSetup = &f
			}
		} else if setupModified != nil && *setupModified {
			f := false
			info.fixedSetup = &f
		} else if strings.Contains(strings.ToLower(setupName), "fixed") {
			t := true
			info.fixedSetup = &t
		}
	}
	return info
}

func splitKV(s string) (key, val string, ok bool) {
	idx := strings.IndexByte(s, ':')
	if idx <= 0 {
		return "", "", false
	}
	key = strings.TrimSpace(s[:idx])
	val = strings.Trim(strings.TrimSpace(s[idx+1:]), `"'`)
	return key, val, true
}

func parseYAMLBool(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes":
		return true
	default:
		return false
	}
}
