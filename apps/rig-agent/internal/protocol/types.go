// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package protocol

import (
	"encoding/json"
	"fmt"
)

// SimID matches SimId in @openpit/protocol (packages/protocol/src/sims.ts).
type SimID string

const (
	SimAC      SimID = "ac"
	SimACC     SimID = "acc"
	SimIRacing SimID = "iracing"
	SimAMS2    SimID = "ams2"
	SimRF2     SimID = "rf2"
	SimLMU     SimID = "lmu"
	SimACEvo   SimID = "ac-evo"
)

// AllSimIDs mirrors SIM_IDS in @openpit/protocol verbatim.
var AllSimIDs = []SimID{
	SimAC,
	SimACC,
	SimIRacing,
	SimAMS2,
	SimRF2,
	SimLMU,
	SimACEvo,
}

// RigStatus matches RigStatus in @openpit/protocol (packages/protocol/src/common.ts).
type RigStatus string

const (
	RigStatusOffline      RigStatus = "offline"
	RigStatusIdle         RigStatus = "idle"
	RigStatusDemo         RigStatus = "demo"
	RigStatusWaitingStart RigStatus = "waiting_start"
	RigStatusRunning      RigStatus = "running"
	RigStatusPaused       RigStatus = "paused"
	RigStatusEnding       RigStatus = "ending"
)

// SessionMode matches SessionMode in @openpit/protocol.
type SessionMode string

const (
	SessionModePractice  SessionMode = "practice"
	SessionModeHotlap    SessionMode = "hotlap"
	SessionModeRaceAI    SessionMode = "race_ai"
	SessionModeRaceGroup SessionMode = "race_group"
	SessionModeTraffic   SessionMode = "traffic"
)

// RigLauncherPolicy matches RigLauncherPolicy in @openpit/protocol.
type RigLauncherPolicy string

const (
	LauncherLockedToStaff   RigLauncherPolicy = "locked_to_staff"
	LauncherWalkupPresets   RigLauncherPolicy = "walkup_presets"
	LauncherFullSelfService RigLauncherPolicy = "full_self_service"
)

// RigCheckStatus matches RigCheckStatus in @openpit/protocol.
type RigCheckStatus string

const (
	RigCheckReady             RigCheckStatus = "ready"
	RigCheckReadyWithWarnings RigCheckStatus = "ready_with_warnings"
	RigCheckNotReady          RigCheckStatus = "not_ready"
)

// TrafficConfig matches TrafficConfigSchema in @openpit/protocol.
type TrafficConfig struct {
	Enabled                bool    `json:"enabled"`
	Lives                  int     `json:"lives"`
	NearMissDistanceMeters float64 `json:"nearMissDistanceMeters"`
	MinSpeedKmh            float64 `json:"minSpeedKmh"`
	NearMissCooldownMs     int     `json:"nearMissCooldownMs"`
	ComboDecayMs           int     `json:"comboDecayMs"`
	Density                string  `json:"density"`
}

// RigCheckItem matches RigCheckItemSchema in @openpit/protocol.
type RigCheckItem struct {
	Name    string `json:"name"`
	Status  string `json:"status"`
	Message string `json:"message"`
}

// RigCheckResult matches RigCheckResultSchema in @openpit/protocol.
type RigCheckResult struct {
	RigID     string         `json:"rigId"`
	Status    RigCheckStatus `json:"status"`
	CheckedAt string         `json:"checkedAt"`
	Items     []RigCheckItem `json:"items"`
}

// TelemetryFrame matches TelemetryFrameSchema in @openpit/protocol/src/sessions.ts verbatim.
type TelemetryFrame struct {
	RigID               string   `json:"rigId"`
	Sim                 SimID    `json:"sim"`
	TimestampMs         int64    `json:"timestampMs"`
	TrackSlug           string   `json:"trackSlug"`
	CarSlug             string   `json:"carSlug"`
	SpeedKmh            float64  `json:"speedKmh"`
	RPM                 float64  `json:"rpm"`
	Gear                int      `json:"gear"`
	Throttle            float64  `json:"throttle"`
	Brake               float64  `json:"brake"`
	Steer               float64  `json:"steer"`
	LapNumber           int      `json:"lapNumber"`
	CurrentLapMs        float64  `json:"currentLapMs"`
	LastLapMs           *float64 `json:"lastLapMs,omitempty"`
	BestLapMs           *float64 `json:"bestLapMs,omitempty"`
	SectorIndex         int      `json:"sectorIndex"`
	NormalizedSplinePos float64  `json:"normalizedSplinePos"`
	WorldX              float64  `json:"worldX"`
	WorldZ              float64  `json:"worldZ"`
	IsValidLap          bool     `json:"isValidLap"`
	InPit               bool     `json:"inPit"`
	Flags               []string `json:"flags"`
	FixedSetup          *bool    `json:"fixedSetup,omitempty"`
	AssistsUsed         []string `json:"assistsUsed,omitempty"`
}

// Lap matches LapSchema in @openpit/protocol/src/sessions.ts verbatim.
type Lap struct {
	ID              string   `json:"id"`
	SessionID       string   `json:"sessionId"`
	RigID           string   `json:"rigId"`
	DriverID        *string  `json:"driverId,omitempty"`
	DriverPublicID  *string  `json:"driverPublicId,omitempty"`
	Sim             SimID    `json:"sim"`
	TrackSlug       string   `json:"trackSlug"`
	CarSlug         string   `json:"carSlug"`
	CarClass        string   `json:"carClass,omitempty"`
	LapNumber       int      `json:"lapNumber"`
	LapTimeMs       int      `json:"lapTimeMs"`
	SectorTimesMs   []int    `json:"sectorTimesMs"`
	IsValid         bool     `json:"isValid"`
	InvalidReason   *string  `json:"invalidReason,omitempty"`
	VerifiedContent bool     `json:"verifiedContent"`
	FixedSetup      bool     `json:"fixedSetup"`
	AssistsUsed     []string `json:"assistsUsed"`
	Version         int      `json:"version"`
	Retracted       bool     `json:"retracted"`
	RecordedAt      string   `json:"recordedAt"`
	UpdatedAt       string   `json:"updatedAt,omitempty"`
}

// IncidentEvent matches IncidentEventSchema in @openpit/protocol/src/sessions.ts verbatim.
type IncidentEvent struct {
	ID          string   `json:"id,omitempty"`
	SessionID   *string  `json:"sessionId,omitempty"`
	RigID       string   `json:"rigId"`
	Sim         SimID    `json:"sim"`
	Type        string   `json:"type"`
	Severity    string   `json:"severity"`
	SpeedKmh    *float64 `json:"speedKmh,omitempty"`
	OtherRigID  *string  `json:"otherRigId,omitempty"`
	Message     string   `json:"message,omitempty"`
	TimestampMs int64    `json:"timestampMs"`
}

// RigHello matches the rig.hello message in RigToServerMessageSchema.
type RigHello struct {
	Type          string  `json:"type"`
	RigID         string  `json:"rigId"`
	AgentVersion  string  `json:"agentVersion"`
	Hostname      string  `json:"hostname,omitempty"`
	OS            string  `json:"os,omitempty"`
	SimsAvailable []SimID `json:"simsAvailable"`
}

func NewRigHello(rigID, agentVersion, hostname, osName string, sims []SimID) RigHello {
	if sims == nil {
		sims = []SimID{}
	}
	return RigHello{
		Type:          "rig.hello",
		RigID:         rigID,
		AgentVersion:  agentVersion,
		Hostname:      hostname,
		OS:            osName,
		SimsAvailable: sims,
	}
}

// RigHeartbeat matches the rig.heartbeat message in RigToServerMessageSchema.
type RigHeartbeat struct {
	Type        string    `json:"type"`
	RigID       string    `json:"rigId"`
	Status      RigStatus `json:"status"`
	ActiveSim   *SimID    `json:"activeSim,omitempty"`
	TimestampMs int64     `json:"timestampMs"`
}

func NewRigHeartbeat(rigID string, status RigStatus, activeSim *SimID, timestampMs int64) RigHeartbeat {
	return RigHeartbeat{
		Type:        "rig.heartbeat",
		RigID:       rigID,
		Status:      status,
		ActiveSim:   activeSim,
		TimestampMs: timestampMs,
	}
}

// RigCheck matches the rig.check message in RigToServerMessageSchema.
type RigCheck struct {
	Type   string         `json:"type"`
	RigID  string         `json:"rigId"`
	Result RigCheckResult `json:"result"`
}

func NewRigCheck(rigID string, result RigCheckResult) RigCheck {
	if result.Items == nil {
		result.Items = []RigCheckItem{}
	}
	return RigCheck{
		Type:   "rig.check",
		RigID:  rigID,
		Result: result,
	}
}

// RigTelemetry matches the rig.telemetry message in RigToServerMessageSchema.
type RigTelemetry struct {
	Type  string         `json:"type"`
	RigID string         `json:"rigId"`
	Frame TelemetryFrame `json:"frame"`
}

func NewRigTelemetry(rigID string, frame TelemetryFrame) RigTelemetry {
	if frame.Flags == nil {
		frame.Flags = []string{}
	}
	return RigTelemetry{
		Type:  "rig.telemetry",
		RigID: rigID,
		Frame: frame,
	}
}

// RigLapCompleted matches the rig.lap_completed message in RigToServerMessageSchema.
type RigLapCompleted struct {
	Type      string  `json:"type"`
	RigID     string  `json:"rigId"`
	SessionID *string `json:"sessionId,omitempty"`
	Lap       Lap     `json:"lap"`
}

func NewRigLapCompleted(rigID string, sessionID *string, lap Lap) RigLapCompleted {
	if lap.SectorTimesMs == nil {
		lap.SectorTimesMs = []int{}
	}
	if lap.AssistsUsed == nil {
		lap.AssistsUsed = []string{}
	}
	return RigLapCompleted{
		Type:      "rig.lap_completed",
		RigID:     rigID,
		SessionID: sessionID,
		Lap:       lap,
	}
}

// RigIncident matches the rig.incident message in RigToServerMessageSchema.
type RigIncident struct {
	Type     string        `json:"type"`
	RigID    string        `json:"rigId"`
	Incident IncidentEvent `json:"incident"`
}

func NewRigIncident(rigID string, incident IncidentEvent) RigIncident {
	return RigIncident{
		Type:     "rig.incident",
		RigID:    rigID,
		Incident: incident,
	}
}

// RigSessionState matches the rig.session_state message in RigToServerMessageSchema.
type RigSessionState struct {
	Type        string    `json:"type"`
	RigID       string    `json:"rigId"`
	SessionID   *string   `json:"sessionId,omitempty"`
	State       RigStatus `json:"state"`
	Sim         *SimID    `json:"sim,omitempty"`
	Message     string    `json:"message,omitempty"`
	TimestampMs int64     `json:"timestampMs"`
}

func NewRigSessionState(rigID string, sessionID *string, state RigStatus, sim *SimID, message string, timestampMs int64) RigSessionState {
	return RigSessionState{
		Type:        "rig.session_state",
		RigID:       rigID,
		SessionID:   sessionID,
		State:       state,
		Sim:         sim,
		Message:     message,
		TimestampMs: timestampMs,
	}
}

// RigInputNav matches the rig.input_nav message in RigToServerMessageSchema.
type RigInputNav struct {
	Type        string `json:"type"`
	RigID       string `json:"rigId"`
	Action      string `json:"action"`
	Source      string `json:"source,omitempty"`
	TimestampMs int64  `json:"timestampMs"`
}

func NewRigInputNav(rigID, action, source string, timestampMs int64) RigInputNav {
	return RigInputNav{
		Type:        "rig.input_nav",
		RigID:       rigID,
		Action:      action,
		Source:      source,
		TimestampMs: timestampMs,
	}
}

// ServerWelcome matches server.welcome in ServerToRigMessageSchema.
type ServerWelcome struct {
	Type           string            `json:"type"`
	RigID          string            `json:"rigId"`
	ServerVersion  string            `json:"serverVersion"`
	LauncherPolicy RigLauncherPolicy `json:"launcherPolicy"`
	ServerTimeMs   int64             `json:"serverTimeMs"`
}

// RigLaunchCommand matches rig.launch in ServerToRigMessageSchema.
type RigLaunchCommand struct {
	Type              string         `json:"type"`
	SessionID         string         `json:"sessionId"`
	Sim               SimID          `json:"sim"`
	TrackSlug         string         `json:"trackSlug"`
	CarSlug           string         `json:"carSlug"`
	SessionMode       SessionMode    `json:"sessionMode"`
	DurationMinutes   int            `json:"durationMinutes"`
	ServerHost        *string        `json:"serverHost,omitempty"`
	ServerPort        *int           `json:"serverPort,omitempty"`
	JoinURI           *string        `json:"joinUri,omitempty"`
	DriverDisplayName *string        `json:"driverDisplayName,omitempty"`
	FixedSetup        *bool          `json:"fixedSetup,omitempty"`
	AssistsAllowed    *bool          `json:"assistsAllowed,omitempty"`
	TrafficConfig     *TrafficConfig `json:"trafficConfig,omitempty"`
}

// RigStartClockCommand matches rig.start_clock in ServerToRigMessageSchema.
type RigStartClockCommand struct {
	Type           string `json:"type"`
	SessionID      string `json:"sessionId"`
	ClockStartedAt string `json:"clockStartedAt"`
	ClockEndsAt    string `json:"clockEndsAt"`
}

// RigExtendTimeCommand matches rig.extend_time in ServerToRigMessageSchema.
type RigExtendTimeCommand struct {
	Type        string `json:"type"`
	SessionID   string `json:"sessionId"`
	AddSeconds  int    `json:"addSeconds"`
	ClockEndsAt string `json:"clockEndsAt"`
}

// RigPauseCommand matches rig.pause in ServerToRigMessageSchema.
type RigPauseCommand struct {
	Type      string `json:"type"`
	SessionID string `json:"sessionId"`
	Reason    string `json:"reason,omitempty"`
}

// RigResumeCommand matches rig.resume in ServerToRigMessageSchema.
type RigResumeCommand struct {
	Type        string `json:"type"`
	SessionID   string `json:"sessionId"`
	ClockEndsAt string `json:"clockEndsAt,omitempty"`
}

// RigEndSessionCommand matches rig.end_session in ServerToRigMessageSchema.
type RigEndSessionCommand struct {
	Type          string         `json:"type"`
	SessionID     string         `json:"sessionId"`
	Reason        string         `json:"reason,omitempty"`
	ShowScoreCard bool           `json:"showScoreCard"`
	Summary       map[string]any `json:"summary,omitempty"`
}

// RigRunCheckCommand matches rig.run_check in ServerToRigMessageSchema.
type RigRunCheckCommand struct {
	Type      string `json:"type"`
	RequestID string `json:"requestId"`
}

// RigMessageCommand matches rig.message in ServerToRigMessageSchema.
type RigMessageCommand struct {
	Type       string `json:"type"`
	Text       string `json:"text"`
	Level      string `json:"level"`
	DurationMs int    `json:"durationMs"`
}

// RigDemoControlCommand matches rig.demo_control in ServerToRigMessageSchema.
type RigDemoControlCommand struct {
	Type      string `json:"type"`
	Action    string `json:"action"`
	Sim       SimID  `json:"sim,omitempty"`
	TrackSlug string `json:"trackSlug,omitempty"`
}

// ServerToRigMessage is a decoded envelope for messages sent from venue-server to rig-agent.
type ServerToRigMessage struct {
	Type        string
	Welcome     *ServerWelcome
	Launch      *RigLaunchCommand
	StartClock  *RigStartClockCommand
	ExtendTime  *RigExtendTimeCommand
	Pause       *RigPauseCommand
	Resume      *RigResumeCommand
	EndSession  *RigEndSessionCommand
	RunCheck    *RigRunCheckCommand
	Message     *RigMessageCommand
	DemoControl *RigDemoControlCommand
}

// DecodeServerToRigMessage parses a ServerToRigMessage JSON envelope strictly by message type.
func DecodeServerToRigMessage(data []byte) (*ServerToRigMessage, error) {
	var env struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(data, &env); err != nil {
		return nil, fmt.Errorf("decode server message envelope: %w", err)
	}
	msg := &ServerToRigMessage{Type: env.Type}
	switch env.Type {
	case "server.welcome":
		var v ServerWelcome
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode server.welcome: %w", err)
		}
		msg.Welcome = &v
	case "rig.launch":
		var v RigLaunchCommand
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.launch: %w", err)
		}
		msg.Launch = &v
	case "rig.start_clock":
		var v RigStartClockCommand
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.start_clock: %w", err)
		}
		msg.StartClock = &v
	case "rig.extend_time":
		var v RigExtendTimeCommand
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.extend_time: %w", err)
		}
		msg.ExtendTime = &v
	case "rig.pause":
		var v RigPauseCommand
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.pause: %w", err)
		}
		msg.Pause = &v
	case "rig.resume":
		var v RigResumeCommand
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.resume: %w", err)
		}
		msg.Resume = &v
	case "rig.end_session":
		v := RigEndSessionCommand{ShowScoreCard: true}
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.end_session: %w", err)
		}
		msg.EndSession = &v
	case "rig.run_check":
		var v RigRunCheckCommand
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.run_check: %w", err)
		}
		msg.RunCheck = &v
	case "rig.message":
		v := RigMessageCommand{Level: "info", DurationMs: 5000}
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.message: %w", err)
		}
		msg.Message = &v
	case "rig.demo_control":
		var v RigDemoControlCommand
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, fmt.Errorf("decode rig.demo_control: %w", err)
		}
		msg.DemoControl = &v
	default:
		return nil, fmt.Errorf("unknown server message type %q", env.Type)
	}
	return msg, nil
}
