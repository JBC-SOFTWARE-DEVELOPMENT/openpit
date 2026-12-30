// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package demo

import (
	"fmt"
	"math"
	"sync"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

const (
	defaultTargetLapMs = 108500.0 // ~1:48.5 GT3 lap at Monza
	defaultTrackSlug   = "monza"
	defaultCarSlug     = "ks_ferrari_488_gt3"
)

type point struct {
	x float64
	z float64
}

// Monza GP closed spline matching packages/sim-adapters/src/catalog/tracks.ts.
var monzaSpline = []point{
	{250, 495},
	{560, 495},
	{785, 495},
	{840, 488},
	{848, 462},
	{872, 448},
	{895, 392},
	{882, 315},
	{838, 240},
	{765, 175},
	{698, 136},
	{656, 128},
	{632, 102},
	{575, 92},
	{512, 100},
	{482, 145},
	{430, 170},
	{355, 176},
	{286, 165},
	{226, 192},
	{182, 232},
	{158, 286},
	{165, 342},
	{130, 392},
	{126, 442},
	{164, 482},
	{250, 495},
}

var (
	monzaCumLen   []float64
	monzaTotalLen float64
)

func init() {
	monzaCumLen = make([]float64, len(monzaSpline))
	total := 0.0
	for i := 1; i < len(monzaSpline); i++ {
		dx := monzaSpline[i].x - monzaSpline[i-1].x
		dz := monzaSpline[i].z - monzaSpline[i-1].z
		total += math.Hypot(dx, dz)
		monzaCumLen[i] = total
	}
	monzaTotalLen = total
}

// Config configures the deterministic synthetic telemetry and lap generator.
type Config struct {
	RigID       string
	Sim         protocol.SimID
	TrackSlug   string
	CarSlug     string
	SessionID   string
	TargetLapMs float64
}

// Generator emits deterministic telemetry frames and lap completions along Monza.
type Generator struct {
	mu            sync.Mutex
	cfg           Config
	splinePos     float64
	lapNumber     int
	currentLapMs  float64
	sectorTimesMs [3]int
	sectorStartMs float64
	lastSector    int
	lastLapMs     *float64
	bestLapMs     *float64
}

// New constructs a deterministic demo telemetry generator.
func New(cfg Config) *Generator {
	if cfg.Sim == "" {
		cfg.Sim = protocol.SimAC
	}
	if cfg.TrackSlug == "" {
		cfg.TrackSlug = defaultTrackSlug
	}
	if cfg.CarSlug == "" {
		cfg.CarSlug = defaultCarSlug
	}
	if cfg.SessionID == "" {
		cfg.SessionID = "demo-session"
	}
	if cfg.TargetLapMs <= 0 {
		cfg.TargetLapMs = defaultTargetLapMs
	}
	return &Generator{
		cfg:       cfg,
		lapNumber: 1,
	}
}

// SetSimAndTrack updates the emitted sim and track slug for rig.demo_control changes.
func (g *Generator) SetSimAndTrack(sim protocol.SimID, trackSlug string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if sim != "" {
		g.cfg.Sim = sim
	}
	if trackSlug != "" {
		g.cfg.TrackSlug = trackSlug
	}
}

// Reset returns the generator to the start/finish line on lap 1.
func (g *Generator) Reset() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.splinePos = 0
	g.lapNumber = 1
	g.currentLapMs = 0
	g.sectorTimesMs = [3]int{}
	g.sectorStartMs = 0
	g.lastSector = 0
	g.lastLapMs = nil
	g.bestLapMs = nil
}

func sampleMonza(t float64) (pos point, heading float64) {
	t = math.Mod(t, 1.0)
	if t < 0 {
		t += 1.0
	}
	dist := t * monzaTotalLen
	for i := 1; i < len(monzaCumLen); i++ {
		if dist <= monzaCumLen[i] || i == len(monzaCumLen)-1 {
			segLen := monzaCumLen[i] - monzaCumLen[i-1]
			frac := 0.0
			if segLen > 0 {
				frac = (dist - monzaCumLen[i-1]) / segLen
			}
			a := monzaSpline[i-1]
			b := monzaSpline[i]
			pos = point{
				x: a.x + (b.x-a.x)*frac,
				z: a.z + (b.z-a.z)*frac,
			}
			heading = math.Atan2(b.z-a.z, b.x-a.x)
			return pos, heading
		}
	}
	return monzaSpline[0], 0
}

func normalizeAngle(rad float64) float64 {
	for rad > math.Pi {
		rad -= 2 * math.Pi
	}
	for rad < -math.Pi {
		rad += 2 * math.Pi
	}
	return rad
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func speedToGearAndRPM(speedKmh float64) (int, float64) {
	switch {
	case speedKmh < 75:
		return 1, clamp(4200+(speedKmh/75)*3800, 4200, 8200)
	case speedKmh < 120:
		return 2, clamp(4600+((speedKmh-75)/45)*3400, 4200, 8200)
	case speedKmh < 165:
		return 3, clamp(4900+((speedKmh-120)/45)*3100, 4200, 8200)
	case speedKmh < 205:
		return 4, clamp(5200+((speedKmh-165)/40)*2800, 4200, 8200)
	case speedKmh < 245:
		return 5, clamp(5600+((speedKmh-205)/40)*2400, 4200, 8200)
	default:
		return 6, clamp(5800+((speedKmh-245)/45)*2400, 4200, 8200)
	}
}

func sectorForPos(pos float64) int {
	if pos < 1.0/3.0 {
		return 0
	}
	if pos < 2.0/3.0 {
		return 1
	}
	return 2
}

// Step advances the demo car by dt and returns the current TelemetryFrame and optional completed Lap.
func (g *Generator) Step(dt time.Duration, nowMs int64) (protocol.TelemetryFrame, *protocol.Lap) {
	g.mu.Lock()
	defer g.mu.Unlock()

	dtMs := float64(dt) / float64(time.Millisecond)
	if dtMs < 0 {
		dtMs = 0
	}

	prevPos := g.splinePos
	rawProgress := prevPos + dtMs/g.cfg.TargetLapMs
	var completedLap *protocol.Lap

	if rawProgress >= 1.0 {
		totalLapMs := int(math.Round(g.currentLapMs + dtMs))
		if totalLapMs < 3 {
			totalLapMs = 3
		}
		s1 := g.sectorTimesMs[0]
		s2 := g.sectorTimesMs[1]
		if s1 <= 0 {
			s1 = totalLapMs / 3
		}
		if s2 <= 0 {
			s2 = totalLapMs / 3
		}
		s3 := totalLapMs - s1 - s2
		if s3 <= 0 {
			s1 = totalLapMs / 3
			s2 = totalLapMs / 3
			s3 = totalLapMs - s1 - s2
		}

		lapNum := g.lapNumber
		completedLap = &protocol.Lap{
			ID:              fmt.Sprintf("demo-%s-%d-%d", g.cfg.RigID, lapNum, nowMs),
			SessionID:       g.cfg.SessionID,
			RigID:           g.cfg.RigID,
			Sim:             g.cfg.Sim,
			TrackSlug:       g.cfg.TrackSlug,
			CarSlug:         g.cfg.CarSlug,
			CarClass:        "GT3",
			LapNumber:       lapNum,
			LapTimeMs:       totalLapMs,
			SectorTimesMs:   []int{s1, s2, s3},
			IsValid:         true,
			VerifiedContent: false,
			FixedSetup:      false,
			AssistsUsed:     []string{},
			Version:         1,
			Retracted:       false,
			RecordedAt:      time.UnixMilli(nowMs).UTC().Format(time.RFC3339),
		}

		lastVal := float64(totalLapMs)
		g.lastLapMs = &lastVal
		if g.bestLapMs == nil || lastVal < *g.bestLapMs {
			bestVal := lastVal
			g.bestLapMs = &bestVal
		}

		g.lapNumber++
		g.splinePos = math.Mod(rawProgress, 1.0)
		g.currentLapMs = g.splinePos * g.cfg.TargetLapMs
		g.sectorTimesMs = [3]int{}
		g.sectorStartMs = 0
		g.lastSector = sectorForPos(g.splinePos)
	} else {
		g.splinePos = rawProgress
		g.currentLapMs += dtMs
		curSector := sectorForPos(g.splinePos)
		if curSector > g.lastSector && g.lastSector < 2 {
			dur := int(math.Round(g.currentLapMs - g.sectorStartMs))
			if dur < 1 {
				dur = 1
			}
			g.sectorTimesMs[g.lastSector] = dur
			g.sectorStartMs = g.currentLapMs
			g.lastSector = curSector
		}
	}

	pos, hCur := sampleMonza(g.splinePos)
	_, hNext := sampleMonza(g.splinePos + 0.025)
	_, hFar := sampleMonza(g.splinePos + 0.05)

	turnNear := normalizeAngle(hNext - hCur)
	turnFar := normalizeAngle(hFar - hCur)
	curvature := math.Abs(turnNear)
	upcoming := math.Abs(turnFar)

	speedKmh := clamp(285.0-curvature*220.0-upcoming*90.0, 92.0, 285.0)
	steer := clamp(turnNear/0.9, -1.0, 1.0)

	brake := 0.0
	throttle := 1.0
	if upcoming > curvature+0.12 && speedKmh > 130 {
		brake = clamp((upcoming-curvature)*1.8, 0, 1)
		throttle = clamp(1.0-brake*1.4, 0, 1)
	} else if curvature > 0.35 {
		throttle = clamp(0.85-curvature*0.4, 0.35, 1.0)
	}

	gear, rpm := speedToGearAndRPM(speedKmh)

	var lastCopy *float64
	if g.lastLapMs != nil {
		v := *g.lastLapMs
		lastCopy = &v
	}
	var bestCopy *float64
	if g.bestLapMs != nil {
		v := *g.bestLapMs
		bestCopy = &v
	}

	frame := protocol.TelemetryFrame{
		RigID:               g.cfg.RigID,
		Sim:                 g.cfg.Sim,
		TimestampMs:         nowMs,
		TrackSlug:           g.cfg.TrackSlug,
		CarSlug:             g.cfg.CarSlug,
		SpeedKmh:            speedKmh,
		RPM:                 rpm,
		Gear:                gear,
		Throttle:            throttle,
		Brake:               brake,
		Steer:               steer,
		LapNumber:           g.lapNumber,
		CurrentLapMs:        g.currentLapMs,
		LastLapMs:           lastCopy,
		BestLapMs:           bestCopy,
		SectorIndex:         sectorForPos(g.splinePos),
		NormalizedSplinePos: clamp(g.splinePos, 0, 1),
		WorldX:              pos.x,
		WorldZ:              pos.z,
		IsValidLap:          true,
		InPit:               false,
		Flags:               []string{},
	}

	return frame, completedLap
}
