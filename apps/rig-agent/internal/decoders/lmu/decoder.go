// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package lmu

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/common"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/rf2"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

const (
	// DefaultBaseURL is the local Le Mans Ultimate REST API endpoint.
	DefaultBaseURL = "http://localhost:6397"
	defaultTimeout = 500 * time.Millisecond
)

type vec3 struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	Z float64 `json:"z"`
}

type standingEntry struct {
	DriverName     string   `json:"driverName"`
	VehicleName    string   `json:"vehicleName"`
	CarName        string   `json:"carName"`
	TrackName      string   `json:"trackName"`
	Player         bool     `json:"player"`
	Focus          bool     `json:"focus"`
	InPits         bool     `json:"inPits"`
	LapsCompleted  int      `json:"lapsCompleted"`
	LapDistance    float64  `json:"lapDistance"`
	Sector         int      `json:"sector"`
	BestLapTime    float64  `json:"bestLapTime"`
	LastLapTime    float64  `json:"lastLapTime"`
	CurrentLapTime float64  `json:"currentLapTime"`
	Speed          *float64 `json:"speed"`
	RPM            float64  `json:"rpm"`
	Gear           int      `json:"gear"`
	Throttle       float64  `json:"throttle"`
	Brake          float64  `json:"brake"`
	Steering       float64  `json:"steering"`
	CarVelocity    *vec3    `json:"carVelocity"`
	CarPosition    *vec3    `json:"carPosition"`
	IsValidLap     *bool    `json:"isValidLap"`
	Flags          []string `json:"flags"`
}

type sessionInfoResp struct {
	TrackName string `json:"trackName"`
}

// Decoder reads Le Mans Ultimate REST API telemetry with fallback to the rF2 SHM decoder.
type Decoder struct {
	baseURL string
	client  *http.Client
	rf2Dec  *rf2.Decoder
}

// NewDecoder constructs an LMU decoder targeting baseURL (defaults to DefaultBaseURL).
func NewDecoder(mem shm.MemorySource, baseURL string) *Decoder {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if baseURL == "" {
		baseURL = DefaultBaseURL
	}
	return &Decoder{
		baseURL: baseURL,
		client:  &http.Client{Timeout: defaultTimeout},
		rf2Dec:  rf2.NewDecoder(mem),
	}
}

func (d *Decoder) SimID() protocol.SimID { return protocol.SimLMU }
func (d *Decoder) Experimental() bool    { return false }
func (d *Decoder) OfflineCapable() bool  { return true }

// Decode fetches /rest/watch/standings (and optional /rest/watch/sessionInfo), falling back to rF2 SHM.
func (d *Decoder) Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	frame, restErr := d.decodeREST(rigID, nowMs)
	if restErr == nil {
		return frame, nil
	}
	fallback, shmErr := d.rf2Dec.Decode(rigID, nowMs)
	if shmErr != nil {
		return nil, errors.Join(fmt.Errorf("lmu rest api failed: %w", restErr), fmt.Errorf("lmu rf2 shm fallback failed: %w", shmErr))
	}
	fallback.Sim = protocol.SimLMU
	fallback.Flags = append(fallback.Flags, "rf2_shm_fallback")
	return fallback, nil
}

func (d *Decoder) decodeREST(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	ctx, cancel := context.WithTimeout(context.Background(), defaultTimeout)
	defer cancel()

	var standings []standingEntry
	if err := d.getJSON(ctx, d.baseURL+"/rest/watch/standings", &standings); err != nil {
		return nil, err
	}
	if len(standings) == 0 {
		return nil, errors.New("lmu standings response empty")
	}

	entry := standings[0]
	for _, candidate := range standings {
		if candidate.Player {
			entry = candidate
			break
		}
		if candidate.Focus {
			entry = candidate
		}
	}

	trackName := entry.TrackName
	var sess sessionInfoResp
	if err := d.getJSON(ctx, d.baseURL+"/rest/watch/sessionInfo", &sess); err == nil && sess.TrackName != "" {
		trackName = sess.TrackName
	}

	carName := entry.VehicleName
	if carName == "" {
		carName = entry.CarName
	}

	speedKmh := 0.0
	if entry.CarVelocity != nil {
		speedMS := math.Hypot(math.Hypot(common.FiniteOrZero(entry.CarVelocity.X), common.FiniteOrZero(entry.CarVelocity.Y)), common.FiniteOrZero(entry.CarVelocity.Z))
		speedKmh = common.FiniteOrZero(speedMS * 3.6)
	} else if entry.Speed != nil {
		speedKmh = common.FiniteOrZero(*entry.Speed)
	}

	var worldX, worldZ float64
	if entry.CarPosition != nil {
		worldX = common.FiniteOrZero(entry.CarPosition.X)
		worldZ = common.FiniteOrZero(entry.CarPosition.Z)
	}

	isValid := true
	if entry.IsValidLap != nil {
		isValid = *entry.IsValidLap
	}
	flags := entry.Flags
	if flags == nil {
		flags = []string{}
	}

	sectorIdx := entry.Sector
	if sectorIdx > 0 {
		sectorIdx--
	}
	if sectorIdx < 0 {
		sectorIdx = 0
	}
	laps := entry.LapsCompleted
	if laps < 0 {
		laps = 0
	}
	curMs := common.FiniteOrZero(entry.CurrentLapTime * 1000)
	if curMs < 0 {
		curMs = 0
	}
	rpm := common.FiniteOrZero(entry.RPM)
	if rpm < 0 {
		rpm = 0
	}

	frame := &protocol.TelemetryFrame{
		RigID:               rigID,
		Sim:                 protocol.SimLMU,
		TimestampMs:         nowMs,
		TrackSlug:           common.Slugify(trackName),
		CarSlug:             common.Slugify(carName),
		SpeedKmh:            speedKmh,
		RPM:                 rpm,
		Gear:                entry.Gear,
		Throttle:            common.Clamp01(entry.Throttle),
		Brake:               common.Clamp01(entry.Brake),
		Steer:               common.ClampNeg1Pos1(entry.Steering),
		LapNumber:           laps,
		CurrentLapMs:        curMs,
		SectorIndex:         sectorIdx,
		NormalizedSplinePos: common.Clamp01(entry.LapDistance),
		WorldX:              worldX,
		WorldZ:              worldZ,
		IsValidLap:          isValid,
		InPit:               entry.InPits,
		Flags:               flags,
	}
	if entry.LastLapTime > 0 {
		if ms := entry.LastLapTime * 1000; common.IsFinite(ms) {
			frame.LastLapMs = &ms
		}
	}
	if entry.BestLapTime > 0 {
		if ms := entry.BestLapTime * 1000; common.IsFinite(ms) {
			frame.BestLapMs = &ms
		}
	}
	return frame, nil
}

func (d *Decoder) getJSON(ctx context.Context, url string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("http %d from %s", resp.StatusCode, url)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(out)
}
