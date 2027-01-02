// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package motion

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net"
	"sync"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

// Format selects the UDP wire encoding for motion telemetry packets.
type Format string

const (
	FormatJSON     Format = "json"
	FormatSimTools Format = "simtools"
)

// State mirrors @openpit/extensions MotionState.
type State string

const (
	StateParked State = "parked"
	StateActive State = "active"
)

// Cue holds normalized 4DOF cues in [-1, 1].
type Cue struct {
	Pitch float64 `json:"pitch"`
	Roll  float64 `json:"roll"`
	Heave float64 `json:"heave"`
	Yaw   float64 `json:"yaw"`
}

// Packet is the JSON UDP datagram sent to local motion controllers / bridges.
type Packet struct {
	RigID       string         `json:"rigId"`
	Sim         protocol.SimID `json:"sim,omitempty"`
	TimestampMs int64          `json:"timestampMs"`
	State       State          `json:"state"`
	Pitch       float64        `json:"pitch"`
	Roll        float64        `json:"roll"`
	Heave       float64        `json:"heave"`
	Yaw         float64        `json:"yaw"`
	SpeedKmh    float64        `json:"speedKmh"`
	RPM         float64        `json:"rpm"`
	Gear        int            `json:"gear"`
	InPit       bool           `json:"inPit"`
}

// Config configures a UDP motion telemetry forwarder.
type Config struct {
	TargetAddr string
	Format     Format
	Intensity  float64
	ParkInPit  bool
}

// Forwarder transmits safety-clamped 4DOF motion cues over UDP.
type Forwarder struct {
	mu        sync.Mutex
	conn      *net.UDPConn
	format    Format
	intensity float64
	parkInPit bool
	closed    bool
}

func clamp(v, lo, hi float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// ComputeCue derives normalized 4DOF cues matching @openpit/extensions.
func ComputeCue(frame protocol.TelemetryFrame, intensity float64) Cue {
	scale := clamp(intensity, 0, 1)
	speedFactor := clamp(frame.SpeedKmh/250.0, 0, 1)
	throttle := clamp(frame.Throttle, 0, 1)
	brake := clamp(frame.Brake, 0, 1)
	steer := clamp(frame.Steer, -1, 1)
	rpm := clamp(frame.RPM/10000.0, 0, 1)

	return Cue{
		Pitch: clamp((throttle*0.65-brake*0.85)*scale, -1, 1),
		Roll:  clamp(steer*(0.35+0.5*speedFactor)*scale, -1, 1),
		Heave: clamp(rpm*0.15*speedFactor*scale, -1, 1),
		Yaw:   clamp(steer*speedFactor*0.6*scale, -1, 1),
	}
}

// NewForwarder opens a UDP socket targeting cfg.TargetAddr.
func NewForwarder(cfg Config) (*Forwarder, error) {
	if cfg.TargetAddr == "" {
		return nil, errors.New("motion target UDP address is required")
	}
	format := cfg.Format
	if format == "" {
		format = FormatJSON
	}
	if format != FormatJSON && format != FormatSimTools {
		return nil, fmt.Errorf("unsupported motion format: %q", format)
	}
	intensity := cfg.Intensity
	if intensity == 0 {
		intensity = 0.8
	}
	intensity = clamp(intensity, 0, 1)

	raddr, err := net.ResolveUDPAddr("udp", cfg.TargetAddr)
	if err != nil {
		return nil, fmt.Errorf("resolve motion UDP addr %q: %w", cfg.TargetAddr, err)
	}
	conn, err := net.DialUDP("udp", nil, raddr)
	if err != nil {
		return nil, fmt.Errorf("dial motion UDP %q: %w", cfg.TargetAddr, err)
	}
	return &Forwarder{
		conn:      conn,
		format:    format,
		intensity: intensity,
		parkInPit: cfg.ParkInPit,
	}, nil
}

// Forward converts a TelemetryFrame into a motion cue packet and writes it over UDP.
func (f *Forwarder) Forward(frame protocol.TelemetryFrame) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.closed {
		return nil
	}

	state := StateActive
	cue := Cue{}
	if f.parkInPit && frame.InPit {
		state = StateParked
	} else {
		cue = ComputeCue(frame, f.intensity)
	}

	pkt := Packet{
		RigID:       frame.RigID,
		Sim:         frame.Sim,
		TimestampMs: frame.TimestampMs,
		State:       state,
		Pitch:       cue.Pitch,
		Roll:        cue.Roll,
		Heave:       cue.Heave,
		Yaw:         cue.Yaw,
		SpeedKmh:    clamp(frame.SpeedKmh, 0, 1000),
		RPM:         clamp(frame.RPM, 0, 30000),
		Gear:        frame.Gear,
		InPit:       frame.InPit,
	}
	return f.writeLocked(pkt)
}

// Park sends a zeroed parked packet so the motion platform returns to neutral safely.
func (f *Forwarder) Park(rigID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.closed {
		return nil
	}
	return f.writeLocked(Packet{
		RigID:       rigID,
		TimestampMs: time.Now().UnixMilli(),
		State:       StateParked,
	})
}

func (f *Forwarder) writeLocked(pkt Packet) error {
	var payload []byte
	if f.format == FormatSimTools {
		line := fmt.Sprintf(
			"S%.2f,R%.0f,G%d,P%.4f,O%.4f,H%.4f,Y%.4f\n",
			pkt.SpeedKmh,
			pkt.RPM,
			pkt.Gear,
			pkt.Pitch,
			pkt.Roll,
			pkt.Heave,
			pkt.Yaw,
		)
		payload = []byte(line)
	} else {
		var err error
		payload, err = json.Marshal(pkt)
		if err != nil {
			return err
		}
	}
	_, err := f.conn.Write(payload)
	return err
}

// Close closes the underlying UDP socket.
func (f *Forwarder) Close() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.closed {
		return nil
	}
	f.closed = true
	return f.conn.Close()
}
