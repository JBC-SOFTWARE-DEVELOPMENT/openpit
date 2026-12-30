// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package acc

import (
	"fmt"
	"math"
	"sync"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/ac"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/common"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

const (
	// MinGraphicsSize covers packetId..flag in ACC SPageFileGraphic (#pragma pack(4)):
	// activeCars(252), carCoordinates[60][3](256..975), carID[60](976..1215),
	// playerCarID(1216), penaltyTime(1220), flag(1224).
	MinGraphicsSize = 1228
	maxACCCars      = 60
	maxMapBufSize   = 4096

	msgRegistrationResult uint8 = 1
	msgRealtimeUpdate     uint8 = 2
	msgRealtimeCarUpdate  uint8 = 3
	msgEntryList          uint8 = 4
	msgTrackData          uint8 = 5
	msgEntryListCar       uint8 = 6
)

type cursor struct {
	b   []byte
	pos int
}

func (c *cursor) u8() (uint8, error) {
	v, ok := common.ReadU8(c.b, c.pos)
	if !ok {
		return 0, fmt.Errorf("acc packet truncated at offset %d (u8)", c.pos)
	}
	c.pos++
	return v, nil
}

func (c *cursor) u16() (uint16, error) {
	v, ok := common.ReadU16(c.b, c.pos)
	if !ok {
		return 0, fmt.Errorf("acc packet truncated at offset %d (u16)", c.pos)
	}
	c.pos += 2
	return v, nil
}

func (c *cursor) i32() (int32, error) {
	v, ok := common.ReadI32(c.b, c.pos)
	if !ok {
		return 0, fmt.Errorf("acc packet truncated at offset %d (i32)", c.pos)
	}
	c.pos += 4
	return v, nil
}

func (c *cursor) f32() (float32, error) {
	v, ok := common.ReadF32(c.b, c.pos)
	if !ok {
		return 0, fmt.Errorf("acc packet truncated at offset %d (f32)", c.pos)
	}
	c.pos += 4
	return v, nil
}

func (c *cursor) str() (string, error) {
	n, err := c.u16()
	if err != nil {
		return "", err
	}
	end := c.pos + int(n)
	if end > len(c.b) || end < c.pos {
		return "", fmt.Errorf("acc packet truncated string at offset %d (len %d)", c.pos, n)
	}
	s := string(c.b[c.pos:end])
	c.pos = end
	return s, nil
}

type lapInfo struct {
	lapTimeMs    int32
	splits       []int32
	isInvalid    bool
	validForBest bool
	isOutlap     bool
	isInlap      bool
}

func (c *cursor) readLapInfo() (lapInfo, error) {
	ms, err := c.i32()
	if err != nil {
		return lapInfo{}, err
	}
	if _, err := c.u16(); err != nil { // carIndex
		return lapInfo{}, err
	}
	if _, err := c.u16(); err != nil { // driverIndex
		return lapInfo{}, err
	}
	splitCount, err := c.u8()
	if err != nil {
		return lapInfo{}, err
	}
	if splitCount > 16 {
		return lapInfo{}, fmt.Errorf("acc packet unreasonable splitCount %d", splitCount)
	}
	splits := make([]int32, 0, splitCount)
	for i := uint8(0); i < splitCount; i++ {
		s, err := c.i32()
		if err != nil {
			return lapInfo{}, err
		}
		splits = append(splits, s)
	}
	inv, err := c.u8()
	if err != nil {
		return lapInfo{}, err
	}
	vfb, err := c.u8()
	if err != nil {
		return lapInfo{}, err
	}
	outlap, err := c.u8()
	if err != nil {
		return lapInfo{}, err
	}
	inlap, err := c.u8()
	if err != nil {
		return lapInfo{}, err
	}
	return lapInfo{
		lapTimeMs:    ms,
		splits:       splits,
		isInvalid:    inv != 0,
		validForBest: vfb != 0,
		isOutlap:     outlap != 0,
		isInlap:      inlap != 0,
	}, nil
}

type carUpdate struct {
	carIndex    uint16
	gear        int
	worldX      float64
	worldZ      float64
	carLocation uint8
	speedKmh    float64
	splinePos   float64
	laps        int
	bestLap     lapInfo
	lastLap     lapInfo
	currentLap  lapInfo
}

// Decoder decodes ACC Broadcasting SDK UDP packets with optional acpmf_* shared memory fallback.
type Decoder struct {
	mem  shm.MemorySource
	pBuf []byte
	gBuf []byte
	sBuf []byte

	mu              sync.Mutex
	verified        bool
	trackName       string
	focusedCarIndex int
	carModels       map[uint16]uint8
	cars            map[uint16]carUpdate
	hasCarUpdate    bool
}

// NewDecoder constructs an ACC decoder backed by optional AC-compatible shared memory fallback.
func NewDecoder(mem shm.MemorySource) *Decoder {
	return &Decoder{
		mem:             mem,
		pBuf:            make([]byte, maxMapBufSize),
		gBuf:            make([]byte, maxMapBufSize),
		sBuf:            make([]byte, maxMapBufSize),
		focusedCarIndex: -1,
		carModels:       make(map[uint16]uint8),
		cars:            make(map[uint16]carUpdate),
	}
}

func (d *Decoder) SimID() protocol.SimID { return protocol.SimACC }
func (d *Decoder) Experimental() bool    { return false }
func (d *Decoder) OfflineCapable() bool  { return true }

// HandlePacket decodes a single ACC Broadcasting SDK outbound UDP message.
func (d *Decoder) HandlePacket(data []byte) error {
	if len(data) == 0 {
		return fmt.Errorf("acc packet empty")
	}
	c := &cursor{b: data}
	msgType, err := c.u8()
	if err != nil {
		return err
	}

	d.mu.Lock()
	defer d.mu.Unlock()

	switch msgType {
	case msgRegistrationResult:
		if _, err := c.i32(); err != nil { // connectionId
			return err
		}
		success, err := c.u8()
		if err != nil {
			return err
		}
		if _, err := c.u8(); err != nil { // readonly
			return err
		}
		errMsg, err := c.str()
		if err != nil {
			return err
		}
		if success == 0 {
			return fmt.Errorf("acc registration rejected: %s", errMsg)
		}
		d.verified = true
		return nil

	case msgRealtimeUpdate:
		for range 2 {
			if _, err := c.u16(); err != nil { // eventIndex, sessionIndex
				return err
			}
		}
		for range 2 {
			if _, err := c.u8(); err != nil { // sessionType, phase
				return err
			}
		}
		for range 2 {
			if _, err := c.f32(); err != nil { // sessionTime, sessionEndTime
				return err
			}
		}
		focused, err := c.i32()
		if err != nil {
			return err
		}
		for range 3 {
			if _, err := c.str(); err != nil { // cameraSet, camera, hudPage
				return err
			}
		}
		isReplay, err := c.u8()
		if err != nil {
			return err
		}
		if isReplay != 0 {
			for range 2 {
				if _, err := c.f32(); err != nil { // replaySessionTime, replayRemainingTime
					return err
				}
			}
		}
		if _, err := c.f32(); err != nil { // timeOfDay
			return err
		}
		for range 5 {
			if _, err := c.u8(); err != nil { // ambient, track, clouds, rain, wetness
				return err
			}
		}
		if _, err := c.readLapInfo(); err != nil { // bestSessionLap
			return err
		}
		d.focusedCarIndex = int(focused)
		d.verified = true
		return nil

	case msgRealtimeCarUpdate:
		carIdx, err := c.u16()
		if err != nil {
			return err
		}
		if _, err := c.u16(); err != nil { // driverIndex
			return err
		}
		if _, err := c.u8(); err != nil { // driverCount
			return err
		}
		gearByte, err := c.u8()
		if err != nil {
			return err
		}
		wx, err := c.f32()
		if err != nil {
			return err
		}
		wy, err := c.f32()
		if err != nil {
			return err
		}
		if _, err := c.f32(); err != nil { // yaw
			return err
		}
		carLoc, err := c.u8()
		if err != nil {
			return err
		}
		kmh, err := c.u16()
		if err != nil {
			return err
		}
		for range 3 {
			if _, err := c.u16(); err != nil { // position, cupPosition, trackPosition
				return err
			}
		}
		spline, err := c.f32()
		if err != nil {
			return err
		}
		laps, err := c.u16()
		if err != nil {
			return err
		}
		if _, err := c.i32(); err != nil { // delta
			return err
		}
		best, err := c.readLapInfo()
		if err != nil {
			return err
		}
		last, err := c.readLapInfo()
		if err != nil {
			return err
		}
		cur, err := c.readLapInfo()
		if err != nil {
			return err
		}
		d.cars[carIdx] = carUpdate{
			carIndex:    carIdx,
			gear:        int(gearByte) - 1,
			worldX:      common.FiniteOrZero(float64(wx)),
			worldZ:      common.FiniteOrZero(float64(wy)),
			carLocation: carLoc,
			speedKmh:    float64(kmh),
			splinePos:   common.Clamp01(float64(spline)),
			laps:        int(laps),
			bestLap:     best,
			lastLap:     last,
			currentLap:  cur,
		}
		d.hasCarUpdate = true
		d.verified = true
		return nil

	case msgTrackData:
		if _, err := c.i32(); err != nil { // connectionId
			return err
		}
		trackName, err := c.str()
		if err != nil {
			return err
		}
		if _, err := c.i32(); err != nil { // trackId
			return err
		}
		if _, err := c.i32(); err != nil { // trackMeters
			return err
		}
		d.trackName = trackName
		return nil

	case msgEntryListCar:
		carIdx, err := c.u16()
		if err != nil {
			return err
		}
		modelType, err := c.u8()
		if err != nil {
			return err
		}
		if _, err := c.str(); err != nil { // teamName
			return err
		}
		if _, err := c.i32(); err != nil { // raceNumber
			return err
		}
		for range 3 {
			if _, err := c.u8(); err != nil { // cupCategory, currentDriverIndex, nationality
				return err
			}
		}
		d.carModels[carIdx] = modelType
		return nil

	case msgEntryList:
		if _, err := c.i32(); err != nil { // connectionId
			return err
		}
		count, err := c.u16()
		if err != nil {
			return err
		}
		for range count {
			if _, err := c.u16(); err != nil {
				return err
			}
		}
		return nil

	default:
		return fmt.Errorf("unknown acc packet type %d", msgType)
	}
}

// DecodeGraphics decodes a little-endian ACC SPageFileGraphic buffer safely.
// ACC layout diverges from AC1 starting at offset 252: activeCars(252),
// carCoordinates[60][3](256..975), carID[60](976..1215), playerCarID(1216),
// penaltyTime(1220), flag(1224).
func DecodeGraphics(b []byte) (ac.Graphics, error) {
	if len(b) < MinGraphicsSize {
		return ac.Graphics{}, fmt.Errorf("acc graphics buffer too short: got %d bytes, need at least %d", len(b), MinGraphicsSize)
	}
	pktID, _ := common.ReadI32(b, 0)
	status, _ := common.ReadI32(b, 4)
	completedLaps, _ := common.ReadI32(b, 132)
	curMs, _ := common.ReadI32(b, 140)
	lastMs, _ := common.ReadI32(b, 144)
	bestMs, _ := common.ReadI32(b, 148)
	inPit, _ := common.ReadI32(b, 160)
	sector, _ := common.ReadI32(b, 164)
	spline, _ := common.ReadF32(b, 248)
	activeCars, _ := common.ReadI32(b, 252)
	playerCarID, _ := common.ReadI32(b, 1216)
	penalty, _ := common.ReadF32(b, 1220)
	flag, _ := common.ReadI32(b, 1224)

	if activeCars < 0 {
		activeCars = 0
	} else if activeCars > maxACCCars {
		activeCars = maxACCCars
	}

	coordIdx := -1
	for i := 0; i < int(activeCars); i++ {
		if id, ok := common.ReadI32(b, 976+i*4); ok && id == playerCarID {
			coordIdx = i
			break
		}
	}
	if coordIdx < 0 && activeCars > 0 {
		coordIdx = 0
	}

	var wx, wy, wz float32
	if coordIdx >= 0 {
		base := 256 + coordIdx*12
		wx, _ = common.ReadF32(b, base)
		wy, _ = common.ReadF32(b, base+4)
		wz, _ = common.ReadF32(b, base+8)
	}

	if completedLaps < 0 {
		completedLaps = 0
	}
	if curMs < 0 {
		curMs = 0
	}
	if sector < 0 {
		sector = 0
	}

	return ac.Graphics{
		PacketID:              pktID,
		Status:                status,
		CompletedLaps:         int(completedLaps),
		CurrentLapMs:          float64(curMs),
		LastLapMs:             float64(lastMs),
		BestLapMs:             float64(bestMs),
		IsInPit:               inPit != 0,
		CurrentSectorIndex:    int(sector),
		NormalizedCarPosition: common.Clamp01(float64(spline)),
		WorldX:                common.FiniteOrZero(float64(wx)),
		WorldY:                common.FiniteOrZero(float64(wy)),
		WorldZ:                common.FiniteOrZero(float64(wz)),
		PenaltyTime:           common.FiniteOrZero(float64(penalty)),
		Flag:                  flag,
	}, nil
}

func (d *Decoder) decodeSHM(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	pn, err := shm.ReadWithFallback(d.mem, ac.PhysicsMapName, d.pBuf)
	if err != nil {
		return nil, fmt.Errorf("read acc physics: %w", err)
	}
	gn, err := shm.ReadWithFallback(d.mem, ac.GraphicsMapName, d.gBuf)
	if err != nil {
		return nil, fmt.Errorf("read acc graphics: %w", err)
	}
	sn, err := shm.ReadWithFallback(d.mem, ac.StaticMapName, d.sBuf)
	if err != nil {
		return nil, fmt.Errorf("read acc static: %w", err)
	}

	p, err := ac.DecodePhysics(d.pBuf[:pn])
	if err != nil {
		return nil, err
	}
	g, err := DecodeGraphics(d.gBuf[:gn])
	if err != nil {
		return nil, err
	}
	s, err := ac.DecodeStatic(d.sBuf[:sn])
	if err != nil {
		return nil, err
	}

	flags := make([]string, 0, 3)
	flagName := accFlagName(g.Flag)
	if flagName != "" {
		flags = append(flags, flagName)
	}
	if g.PenaltyTime > 0 && flagName != "penalty" {
		flags = append(flags, "penalty")
	}

	assists := make([]string, 0, 5)
	if s.AidStability > 0 {
		assists = append(assists, "stability")
	}
	if s.AidAutoCltch {
		assists = append(assists, "auto_clutch")
	}
	if s.AidAutoBlip {
		assists = append(assists, "auto_blip")
	}
	if p.TC > 0 {
		assists = append(assists, "tc")
	}
	if p.ABS > 0 {
		assists = append(assists, "abs")
	}

	frame := &protocol.TelemetryFrame{
		RigID:               rigID,
		Sim:                 protocol.SimACC,
		TimestampMs:         nowMs,
		TrackSlug:           common.Slugify(s.Track),
		CarSlug:             common.Slugify(s.CarModel),
		SpeedKmh:            p.SpeedKmh,
		RPM:                 p.RPM,
		Gear:                p.Gear,
		Throttle:            p.Gas,
		Brake:               p.Brake,
		Steer:               p.SteerAngle,
		LapNumber:           g.CompletedLaps,
		CurrentLapMs:        g.CurrentLapMs,
		SectorIndex:         g.CurrentSectorIndex,
		NormalizedSplinePos: g.NormalizedCarPosition,
		WorldX:              g.WorldX,
		WorldZ:              g.WorldZ,
		IsValidLap:          g.PenaltyTime <= 0 && g.Flag != 3 && g.Flag != 6 && p.NumberOfTyresOut < 4,
		InPit:               g.IsInPit,
		Flags:               flags,
		AssistsUsed:         assists,
	}
	if g.LastLapMs > 0 {
		v := g.LastLapMs
		frame.LastLapMs = &v
	}
	if g.BestLapMs > 0 {
		v := g.BestLapMs
		frame.BestLapMs = &v
	}
	return frame, nil
}

func accFlagName(code int32) string {
	switch code {
	case 1:
		return "blue"
	case 2:
		return "yellow"
	case 3:
		return "black"
	case 4:
		return "white"
	case 5:
		return "checkered"
	case 6:
		return "penalty"
	default:
		return ""
	}
}

// Decode returns the latest ACC UDP frame when available, falling back to ACC shared memory.
func (d *Decoder) Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	if d.hasCarUpdate && len(d.cars) > 0 {
		var car carUpdate
		var found bool
		if d.focusedCarIndex >= 0 && d.focusedCarIndex <= math.MaxUint16 {
			car, found = d.cars[uint16(d.focusedCarIndex)]
		}
		if !found {
			minIdx := uint16(math.MaxUint16)
			for idx := range d.cars {
				if !found || idx < minIdx {
					minIdx = idx
					found = true
				}
			}
			car = d.cars[minIdx]
		}
		if found {
			carSlug := "unknown"
			if model, ok := d.carModels[car.carIndex]; ok {
				carSlug = fmt.Sprintf("acc_model_%d", model)
			}
			flags := make([]string, 0, 2)
			if d.verified {
				flags = append(flags, "verified")
			}
			inPit := car.carLocation == 2 || car.carLocation == 3 || car.carLocation == 4
			curMs := float64(0)
			if car.currentLap.lapTimeMs > 0 {
				curMs = float64(car.currentLap.lapTimeMs)
			}
			frame := &protocol.TelemetryFrame{
				RigID:               rigID,
				Sim:                 protocol.SimACC,
				TimestampMs:         nowMs,
				TrackSlug:           common.Slugify(d.trackName),
				CarSlug:             carSlug,
				SpeedKmh:            car.speedKmh,
				Gear:                car.gear,
				LapNumber:           car.laps,
				CurrentLapMs:        curMs,
				SectorIndex:         len(car.currentLap.splits),
				NormalizedSplinePos: car.splinePos,
				WorldX:              car.worldX,
				WorldZ:              car.worldZ,
				IsValidLap:          !car.currentLap.isInvalid,
				InPit:               inPit,
				Flags:               flags,
			}
			if car.lastLap.lapTimeMs > 0 {
				v := float64(car.lastLap.lapTimeMs)
				frame.LastLapMs = &v
			}
			if car.bestLap.lapTimeMs > 0 {
				v := float64(car.bestLap.lapTimeMs)
				frame.BestLapMs = &v
			}
			// Enrich pedal/RPM/steer data from ACC shared memory if present.
			if shmFrame, err := d.decodeSHM(rigID, nowMs); err == nil {
				frame.RPM = shmFrame.RPM
				frame.Throttle = shmFrame.Throttle
				frame.Brake = shmFrame.Brake
				frame.Steer = shmFrame.Steer
				if frame.TrackSlug == "unknown" && shmFrame.TrackSlug != "unknown" {
					frame.TrackSlug = shmFrame.TrackSlug
				}
				if frame.CarSlug == "unknown" && shmFrame.CarSlug != "unknown" {
					frame.CarSlug = shmFrame.CarSlug
				}
			}
			return frame, nil
		}
	}

	shmFrame, err := d.decodeSHM(rigID, nowMs)
	if err != nil {
		return nil, fmt.Errorf("acc telemetry unavailable (no UDP data and SHM fallback failed): %w", err)
	}
	shmFrame.Flags = append(shmFrame.Flags, "shm_fallback")
	return shmFrame, nil
}
