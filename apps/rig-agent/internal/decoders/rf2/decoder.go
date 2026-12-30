// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package rf2

import (
	"errors"
	"fmt"
	"math"
	"sync"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/common"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

const (
	// TelemetryMapName is the rFactor 2 shared memory plugin telemetry buffer name.
	TelemetryMapName = `$rFactor2SMMP_Telemetry$`
	// ScoringMapName is the rFactor 2 shared memory plugin scoring buffer name.
	ScoringMapName = `$rFactor2SMMP_Scoring$`

	telemetryHeaderSize  = 16
	vehicleTelemetrySize = 452
	scoringHeaderSize    = 12

	// Under #pragma pack(push, 4), rF2ScoringInfo sums to 540 bytes:
	// mTrackName[64](64) + mSession(4) + mCurrentET(8) + mEndET(8) + mMaxLaps(4) +
	// mLapDist(8) + mResultsStreamPointer[8](8) + mNumVehicles(4) + mGamePhase(1) +
	// mYellowFlagState(1) + mSectorFlag[3](3) + mStartLight(1) + mNumRedLights(1) +
	// mInRealtime(1) + mPlayerName[32](32) + mPlrFileName[64](64) + mDarkCloud(8) +
	// mRaining(8) + mAmbientTemp(8) + mTrackTemp(8) + mWind[3](24) + mMinPathWetness(8) +
	// mMaxPathWetness(8) + mGameMode(1) + mIsPasswordProtected(1) + mServerPort(2) +
	// mServerPublicIP(4) + mMaxPlayers(4) + mServerName[32](32) + mStartET(float,4) +
	// mAvgPathWetness(8) + mExpansion[200](200) = 540 bytes.
	scoringInfoSize       = 540
	ScoringVehiclesOffset = scoringHeaderSize + scoringInfoSize // 552
	vehicleScoringMinSize = 288
	vehicleScoringStride  = 584

	// MinTelemetrySize covers header + 1 vehicle telemetry record through filtered pedals.
	MinTelemetrySize = telemetryHeaderSize + vehicleTelemetrySize // 468
	// MinScoringSize covers header + rF2ScoringInfo + 1 vehicle scoring record through mPos.
	MinScoringSize = ScoringVehiclesOffset + vehicleScoringMinSize // 840

	maxTelemetryReadSize = 64 * 1024
	maxScoringReadSize   = 64 * 1024
)

// ErrTornFrame is returned when double-buffered rF2 version update begin/end counters differ.
var ErrTornFrame = errors.New("rf2 shared memory torn frame")

// VehicleTelemetry holds decoded fields from rF2VehicleTelemetry.
type VehicleTelemetry struct {
	ID          int32
	LapNumber   int
	ElapsedTime float64
	LapStartET  float64
	VehicleName string
	TrackName   string
	WorldX      float64
	WorldZ      float64
	SpeedKmh    float64
	Gear        int
	RPM         float64
	Throttle    float64
	Brake       float64
	Steer       float64
}

// Scoring holds decoded fields for the player vehicle from rF2Scoring.
type Scoring struct {
	PlayerID    int32
	TrackName   string
	VehicleName string
	CurrentET   float64
	TrackLength float64
	LapDist     float64
	TotalLaps   int
	SectorIndex int
	BestLapSec  float64
	LastLapSec  float64
	LapStartET  float64
	InPits      bool
	WorldX      float64
	WorldZ      float64
}

// DecodeTelemetry decodes the first vehicle from an $rFactor2SMMP_Telemetry$ snapshot.
func DecodeTelemetry(b []byte) (VehicleTelemetry, error) {
	return DecodeTelemetryForID(b, 0, false)
}

// DecodeTelemetryForID decodes the vehicle matching playerID from $rFactor2SMMP_Telemetry$,
// falling back to slot 0 when hasPlayerID is false or no matching slot exists.
func DecodeTelemetryForID(b []byte, playerID int32, hasPlayerID bool) (VehicleTelemetry, error) {
	if len(b) < MinTelemetrySize {
		return VehicleTelemetry{}, fmt.Errorf("rf2 telemetry buffer too short: got %d, need at least %d", len(b), MinTelemetrySize)
	}
	begin, _ := common.ReadU32(b, 0)
	end, _ := common.ReadU32(b, 4)
	if begin != end {
		return VehicleTelemetry{}, fmt.Errorf("%w: begin=%d end=%d", ErrTornFrame, begin, end)
	}
	numVehicles, _ := common.ReadI32(b, 12)
	if numVehicles < 1 {
		return VehicleTelemetry{}, fmt.Errorf("rf2 telemetry has no vehicles (numVehicles=%d)", numVehicles)
	}

	v := telemetryHeaderSize
	if hasPlayerID {
		for i := 0; i < int(numVehicles); i++ {
			off := telemetryHeaderSize + i*vehicleTelemetrySize
			if off+vehicleTelemetrySize > len(b) {
				break
			}
			if id, ok := common.ReadI32(b, off); ok && id == playerID {
				v = off
				break
			}
		}
	}

	id, _ := common.ReadI32(b, v)
	elapsed, _ := common.ReadF64(b, v+12)
	lapNum, _ := common.ReadI32(b, v+20)
	lapStart, _ := common.ReadF64(b, v+24)
	vehName := common.ReadASCIIZ(b, v+32, 64)
	trkName := common.ReadASCIIZ(b, v+96, 64)
	wx, _ := common.ReadF64(b, v+160)
	wz, _ := common.ReadF64(b, v+176)
	vx, _ := common.ReadF64(b, v+184)
	vy, _ := common.ReadF64(b, v+192)
	vz, _ := common.ReadF64(b, v+200)
	gear, _ := common.ReadI32(b, v+352)
	rpm, _ := common.ReadF64(b, v+356)
	throttle, _ := common.ReadF64(b, v+388)
	brake, _ := common.ReadF64(b, v+396)
	steer, _ := common.ReadF64(b, v+404)

	speedMS := math.Hypot(math.Hypot(common.FiniteOrZero(vx), common.FiniteOrZero(vy)), common.FiniteOrZero(vz))
	if lapNum < 0 {
		lapNum = 0
	}
	rpmVal := common.FiniteOrZero(rpm)
	if rpmVal < 0 {
		rpmVal = 0
	}

	return VehicleTelemetry{
		ID:          id,
		LapNumber:   int(lapNum),
		ElapsedTime: common.FiniteOrZero(elapsed),
		LapStartET:  common.FiniteOrZero(lapStart),
		VehicleName: vehName,
		TrackName:   trkName,
		WorldX:      common.FiniteOrZero(wx),
		WorldZ:      common.FiniteOrZero(wz),
		SpeedKmh:    common.FiniteOrZero(speedMS * 3.6),
		Gear:        int(gear),
		RPM:         rpmVal,
		Throttle:    common.Clamp01(throttle),
		Brake:       common.Clamp01(brake),
		Steer:       common.ClampNeg1Pos1(steer),
	}, nil
}

// DecodeScoring decodes the player vehicle (or first vehicle) from an $rFactor2SMMP_Scoring$ snapshot.
func DecodeScoring(b []byte) (Scoring, error) {
	if len(b) < MinScoringSize {
		return Scoring{}, fmt.Errorf("rf2 scoring buffer too short: got %d, need at least %d", len(b), MinScoringSize)
	}
	begin, _ := common.ReadU32(b, 0)
	end, _ := common.ReadU32(b, 4)
	if begin != end {
		return Scoring{}, fmt.Errorf("%w: scoring begin=%d end=%d", ErrTornFrame, begin, end)
	}
	trackName := common.ReadASCIIZ(b, 12, 64)
	currentET, _ := common.ReadF64(b, 80)
	trackLen, _ := common.ReadF64(b, 100)
	numVehicles, _ := common.ReadI32(b, 116)
	if numVehicles < 1 {
		return Scoring{}, fmt.Errorf("rf2 scoring has no vehicles (numVehicles=%d)", numVehicles)
	}

	chosen := ScoringVehiclesOffset
	for i := 0; i < int(numVehicles); i++ {
		off := ScoringVehiclesOffset + i*vehicleScoringStride
		if off+vehicleScoringMinSize > len(b) {
			break
		}
		if isPlayer, ok := common.ReadU8(b, off+196); ok && isPlayer != 0 {
			chosen = off
			break
		}
	}

	playerID, _ := common.ReadI32(b, chosen)
	vehName := common.ReadASCIIZ(b, chosen+36, 64)
	totalLaps, _ := common.ReadI16(b, chosen+100)
	rawSector, _ := common.ReadU8(b, chosen+102)
	lapDist, _ := common.ReadF64(b, chosen+104)
	bestSec, _ := common.ReadF64(b, chosen+144)
	lastSec, _ := common.ReadF64(b, chosen+168)
	inPits, _ := common.ReadU8(b, chosen+198)
	lapStartET, _ := common.ReadF64(b, chosen+256)
	wx, _ := common.ReadF64(b, chosen+264)
	wz, _ := common.ReadF64(b, chosen+280)

	// rF2 encodes sectors as 1=S1, 2=S2, 0=S3.
	sectorIdx := 0
	switch rawSector {
	case 1:
		sectorIdx = 0
	case 2:
		sectorIdx = 1
	default:
		sectorIdx = 2
	}
	if totalLaps < 0 {
		totalLaps = 0
	}

	return Scoring{
		PlayerID:    playerID,
		TrackName:   trackName,
		VehicleName: vehName,
		CurrentET:   common.FiniteOrZero(currentET),
		TrackLength: common.FiniteOrZero(trackLen),
		LapDist:     common.FiniteOrZero(lapDist),
		TotalLaps:   int(totalLaps),
		SectorIndex: sectorIdx,
		BestLapSec:  common.FiniteOrZero(bestSec),
		LastLapSec:  common.FiniteOrZero(lastSec),
		LapStartET:  common.FiniteOrZero(lapStartET),
		InPits:      inPits != 0,
		WorldX:      common.FiniteOrZero(wx),
		WorldZ:      common.FiniteOrZero(wz),
	}, nil
}

// Decoder reads rFactor 2 telemetry and scoring shared memory maps.
type Decoder struct {
	mem  shm.MemorySource
	mu   sync.Mutex
	tBuf []byte
	sBuf []byte
}

// NewDecoder constructs an rFactor 2 decoder backed by mem.
func NewDecoder(mem shm.MemorySource) *Decoder {
	return &Decoder{
		mem:  mem,
		tBuf: make([]byte, maxTelemetryReadSize),
		sBuf: make([]byte, maxScoringReadSize),
	}
}

func (d *Decoder) SimID() protocol.SimID { return protocol.SimRF2 }
func (d *Decoder) Experimental() bool    { return false }
func (d *Decoder) OfflineCapable() bool  { return true }

// Decode merges $rFactor2SMMP_Telemetry$ with optional $rFactor2SMMP_Scoring$ into a TelemetryFrame,
// reading scoring first so telemetry matches the player vehicle mID.
func (d *Decoder) Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	var sco Scoring
	hasScoring := false
	if sn, sErr := shm.ReadWithFallback(d.mem, ScoringMapName, d.sBuf); sErr == nil {
		if decoded, decErr := DecodeScoring(d.sBuf[:sn]); decErr == nil {
			sco = decoded
			hasScoring = true
		}
	}

	tn, err := shm.ReadWithFallback(d.mem, TelemetryMapName, d.tBuf)
	if err != nil {
		return nil, fmt.Errorf("read rf2 telemetry: %w", err)
	}
	tel, err := DecodeTelemetryForID(d.tBuf[:tn], sco.PlayerID, hasScoring)
	if err != nil {
		return nil, err
	}

	curLapMs := common.FiniteOrZero((tel.ElapsedTime - tel.LapStartET) * 1000)
	if curLapMs < 0 {
		curLapMs = 0
	}

	frame := &protocol.TelemetryFrame{
		RigID:        rigID,
		Sim:          protocol.SimRF2,
		TimestampMs:  nowMs,
		TrackSlug:    common.Slugify(tel.TrackName),
		CarSlug:      common.Slugify(tel.VehicleName),
		SpeedKmh:     common.FiniteOrZero(tel.SpeedKmh),
		RPM:          tel.RPM,
		Gear:         tel.Gear,
		Throttle:     tel.Throttle,
		Brake:        tel.Brake,
		Steer:        tel.Steer,
		LapNumber:    tel.LapNumber,
		CurrentLapMs: curLapMs,
		WorldX:       tel.WorldX,
		WorldZ:       tel.WorldZ,
		IsValidLap:   true,
		Flags:        []string{},
	}

	if hasScoring {
		if sco.TrackName != "" {
			frame.TrackSlug = common.Slugify(sco.TrackName)
		}
		if sco.VehicleName != "" {
			frame.CarSlug = common.Slugify(sco.VehicleName)
		}
		frame.LapNumber = sco.TotalLaps
		frame.SectorIndex = sco.SectorIndex
		frame.InPit = sco.InPits
		if sco.TrackLength > 0 {
			frame.NormalizedSplinePos = common.Clamp01(sco.LapDist / sco.TrackLength)
		}
		if sco.CurrentET >= sco.LapStartET && sco.LapStartET > 0 {
			ms := common.FiniteOrZero((sco.CurrentET - sco.LapStartET) * 1000)
			if ms < 0 {
				ms = 0
			}
			frame.CurrentLapMs = ms
		}
		if sco.LastLapSec > 0 {
			if ms := sco.LastLapSec * 1000; common.IsFinite(ms) {
				frame.LastLapMs = &ms
			}
		}
		if sco.BestLapSec > 0 {
			if ms := sco.BestLapSec * 1000; common.IsFinite(ms) {
				frame.BestLapMs = &ms
			}
		}
	}

	return frame, nil
}
