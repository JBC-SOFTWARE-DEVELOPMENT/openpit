// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package wsclient

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

const (
	defaultHeartbeatInterval = 5 * time.Second
	defaultTelemetryHz       = 10
	defaultInitialBackoff    = 250 * time.Millisecond
	defaultMaxBackoff        = 10 * time.Second
	defaultWriteTimeout      = 5 * time.Second
	defaultStableUptime      = 5 * time.Second
	defaultOutboxSize        = 64
	defaultAgentVersion      = "0.1.0"
)

// ErrNotConnected is returned when attempting to send while disconnected.
var ErrNotConnected = errors.New("websocket client is not connected")

// ErrQueueFull is returned when the outbound message buffer is saturated.
var ErrQueueFull = errors.New("websocket outbound queue is full")

// Config configures the pure-Go venue-server WebSocket client.
type Config struct {
	ServerURL         string
	RigID             string
	Token             string
	AgentVersion      string
	Hostname          string
	OS                string
	SimsAvailable     []protocol.SimID
	HeartbeatInterval time.Duration
	TelemetryHz       int
	InitialBackoff    time.Duration
	MaxBackoff        time.Duration
	StableUptime      time.Duration
	WriteTimeout      time.Duration
	StatusFunc        func() (protocol.RigStatus, *protocol.SimID)
	OnMessage         func(ctx context.Context, msg *protocol.ServerToRigMessage)
	OnConnect         func(ctx context.Context)
	OnDisconnect      func(err error)
	Logger            *slog.Logger
	Now               func() time.Time
}

// Client maintains a persistent authenticated WebSocket session to /ws/rig.
type Client struct {
	cfg               Config
	wsURL             string
	telemetryInterval time.Duration

	mu                sync.Mutex
	outbox            chan []byte
	lastTelemetrySent time.Time
}

func shouldResetBackoff(uptime, minStable time.Duration) bool {
	return uptime >= minStable
}

// BuildWSURL converts an HTTP(S) or WS(S) venue server URL to its /ws/rig WebSocket endpoint.
func BuildWSURL(serverURL string) (string, error) {
	trimmed := strings.TrimSpace(serverURL)
	if trimmed == "" {
		return "", errors.New("server URL must not be empty")
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("parse server URL: %w", err)
	}
	switch strings.ToLower(u.Scheme) {
	case "http":
		u.Scheme = "ws"
	case "https":
		u.Scheme = "wss"
	case "ws", "wss":
	default:
		return "", fmt.Errorf("unsupported server URL scheme %q", u.Scheme)
	}
	if u.Host == "" {
		return "", errors.New("server URL must include a host")
	}
	cleanPath := strings.TrimRight(u.Path, "/")
	if !strings.HasSuffix(cleanPath, "/ws/rig") {
		cleanPath += "/ws/rig"
	}
	u.Path = cleanPath
	return u.String(), nil
}

// New creates a WebSocket Client configured for /ws/rig with X-Rig-Token auth.
func New(cfg Config) *Client {
	if cfg.AgentVersion == "" {
		cfg.AgentVersion = defaultAgentVersion
	}
	if cfg.Hostname == "" {
		if h, err := os.Hostname(); err == nil {
			cfg.Hostname = h
		}
	}
	if cfg.OS == "" {
		cfg.OS = runtime.GOOS
	}
	if cfg.HeartbeatInterval <= 0 {
		cfg.HeartbeatInterval = defaultHeartbeatInterval
	}
	if cfg.TelemetryHz <= 0 {
		cfg.TelemetryHz = defaultTelemetryHz
	}
	if cfg.InitialBackoff <= 0 {
		cfg.InitialBackoff = defaultInitialBackoff
	}
	if cfg.MaxBackoff <= 0 {
		cfg.MaxBackoff = defaultMaxBackoff
	}
	if cfg.MaxBackoff < cfg.InitialBackoff {
		cfg.MaxBackoff = cfg.InitialBackoff
	}
	if cfg.StableUptime <= 0 {
		cfg.StableUptime = defaultStableUptime
	}
	if cfg.WriteTimeout <= 0 {
		cfg.WriteTimeout = defaultWriteTimeout
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.SimsAvailable == nil {
		cfg.SimsAvailable = []protocol.SimID{}
	}
	interval := time.Duration(float64(time.Second) / float64(cfg.TelemetryHz))
	wsURL, _ := BuildWSURL(cfg.ServerURL)
	return &Client{
		cfg:               cfg,
		wsURL:             wsURL,
		telemetryInterval: interval,
	}
}

// Run connects and reconnects with exponential backoff (250ms..10s default) until ctx is canceled.
func (c *Client) Run(ctx context.Context) error {
	wsURL, err := BuildWSURL(c.cfg.ServerURL)
	if err != nil {
		return err
	}
	c.wsURL = wsURL

	backoff := c.cfg.InitialBackoff
	for {
		if err := ctx.Err(); err != nil {
			return err
		}

		uptime, connErr := c.runOnce(ctx)
		if err := ctx.Err(); err != nil {
			return err
		}
		if shouldResetBackoff(uptime, c.cfg.StableUptime) {
			backoff = c.cfg.InitialBackoff
		}
		if connErr != nil {
			c.cfg.Logger.Warn("ws connection closed", "url", c.wsURL, "err", connErr, "uptime", uptime, "retryIn", backoff)
			if c.cfg.OnDisconnect != nil {
				c.cfg.OnDisconnect(connErr)
			}
		}

		timer := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}

		backoff *= 2
		if backoff > c.cfg.MaxBackoff {
			backoff = c.cfg.MaxBackoff
		}
	}
}

func (c *Client) runOnce(ctx context.Context) (time.Duration, error) {
	headers := http.Header{}
	if c.cfg.Token != "" {
		headers.Set("X-Rig-Token", c.cfg.Token)
	}

	dialCtx, cancelDial := context.WithTimeout(ctx, c.cfg.WriteTimeout)
	conn, _, err := websocket.Dial(dialCtx, c.wsURL, &websocket.DialOptions{
		HTTPHeader: headers,
	})
	cancelDial()
	if err != nil {
		return 0, fmt.Errorf("dial %s: %w", c.wsURL, err)
	}
	defer func() {
		_ = conn.CloseNow()
	}()

	// Always send rig.hello as the first frame before starting background loops.
	hello := protocol.NewRigHello(c.cfg.RigID, c.cfg.AgentVersion, c.cfg.Hostname, c.cfg.OS, c.cfg.SimsAvailable)
	helloBytes, err := json.Marshal(hello)
	if err != nil {
		return 0, fmt.Errorf("marshal rig.hello: %w", err)
	}
	if err := c.writeFrame(ctx, conn, helloBytes); err != nil {
		return 0, fmt.Errorf("send rig.hello: %w", err)
	}

	connStart := c.cfg.Now()
	connCtx, cancelConn := context.WithCancel(ctx)
	outbox := make(chan []byte, defaultOutboxSize)
	c.mu.Lock()
	c.outbox = outbox
	c.lastTelemetrySent = time.Time{}
	c.mu.Unlock()

	var wg sync.WaitGroup
	wg.Add(2)
	go c.writerLoop(connCtx, cancelConn, conn, outbox, &wg)
	go c.heartbeatLoop(connCtx, &wg)

	if c.cfg.OnConnect != nil {
		c.cfg.OnConnect(connCtx)
	}

	var readErr error
	for {
		_, data, err := conn.Read(connCtx)
		if err != nil {
			readErr = err
			break
		}
		msg, decErr := protocol.DecodeServerToRigMessage(data)
		if decErr != nil {
			c.cfg.Logger.Warn("ignoring invalid server message", "err", decErr)
			continue
		}
		if c.cfg.OnMessage != nil {
			c.cfg.OnMessage(connCtx, msg)
		}
	}

	c.mu.Lock()
	if c.outbox == outbox {
		c.outbox = nil
	}
	c.mu.Unlock()

	cancelConn()
	_ = conn.CloseNow()
	wg.Wait()
	return c.cfg.Now().Sub(connStart), readErr
}

func (c *Client) writeFrame(ctx context.Context, conn *websocket.Conn, payload []byte) error {
	wctx, cancel := context.WithTimeout(ctx, c.cfg.WriteTimeout)
	defer cancel()
	return conn.Write(wctx, websocket.MessageText, payload)
}

func (c *Client) writerLoop(ctx context.Context, cancel context.CancelFunc, conn *websocket.Conn, outbox <-chan []byte, wg *sync.WaitGroup) {
	defer wg.Done()
	for {
		select {
		case <-ctx.Done():
			return
		case payload := <-outbox:
			if err := c.writeFrame(ctx, conn, payload); err != nil {
				cancel()
				return
			}
		}
	}
}

func (c *Client) heartbeatLoop(ctx context.Context, wg *sync.WaitGroup) {
	defer wg.Done()
	ticker := time.NewTicker(c.cfg.HeartbeatInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_ = c.SendHeartbeat()
		}
	}
}

// Send marshals and queues an outbound message on the active connection.
func (c *Client) Send(msg any) error {
	payload, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("marshal outbound message: %w", err)
	}
	c.mu.Lock()
	outbox := c.outbox
	c.mu.Unlock()
	if outbox == nil {
		return ErrNotConnected
	}
	select {
	case outbox <- payload:
		return nil
	default:
		return ErrQueueFull
	}
}

// SendHeartbeat queues a rig.heartbeat with current rig status and active sim.
func (c *Client) SendHeartbeat() error {
	status := protocol.RigStatusIdle
	var activeSim *protocol.SimID
	if c.cfg.StatusFunc != nil {
		status, activeSim = c.cfg.StatusFunc()
	}
	return c.Send(protocol.NewRigHeartbeat(c.cfg.RigID, status, activeSim, c.cfg.Now().UnixMilli()))
}

// SendCheck queues a rig.check result message.
func (c *Client) SendCheck(result protocol.RigCheckResult) error {
	return c.Send(protocol.NewRigCheck(c.cfg.RigID, result))
}

// SendTelemetry queues a rig.telemetry frame paced to Config.TelemetryHz.
// Frames arriving faster than the configured interval are dropped without error.
// lastTelemetrySent is updated only after the frame is successfully queued.
func (c *Client) SendTelemetry(frame protocol.TelemetryFrame) error {
	now := c.cfg.Now()
	c.mu.Lock()
	if c.outbox == nil {
		c.mu.Unlock()
		return ErrNotConnected
	}
	if !c.lastTelemetrySent.IsZero() && now.Sub(c.lastTelemetrySent) < c.telemetryInterval {
		c.mu.Unlock()
		return nil
	}
	c.mu.Unlock()

	payload, err := json.Marshal(protocol.NewRigTelemetry(c.cfg.RigID, frame))
	if err != nil {
		return fmt.Errorf("marshal outbound message: %w", err)
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.outbox == nil {
		return ErrNotConnected
	}
	if !c.lastTelemetrySent.IsZero() && now.Sub(c.lastTelemetrySent) < c.telemetryInterval {
		return nil
	}
	select {
	case c.outbox <- payload:
		c.lastTelemetrySent = now
		return nil
	default:
		return ErrQueueFull
	}
}

// SendLapCompleted queues a rig.lap_completed message.
func (c *Client) SendLapCompleted(sessionID *string, lap protocol.Lap) error {
	return c.Send(protocol.NewRigLapCompleted(c.cfg.RigID, sessionID, lap))
}

// SendIncident queues a rig.incident message.
func (c *Client) SendIncident(incident protocol.IncidentEvent) error {
	return c.Send(protocol.NewRigIncident(c.cfg.RigID, incident))
}

// SendSessionState queues a rig.session_state message.
func (c *Client) SendSessionState(sessionID *string, state protocol.RigStatus, sim *protocol.SimID, message string) error {
	return c.Send(protocol.NewRigSessionState(c.cfg.RigID, sessionID, state, sim, message, c.cfg.Now().UnixMilli()))
}

// SendInputNav queues a rig.input_nav message.
func (c *Client) SendInputNav(nav protocol.RigInputNav) error {
	return c.Send(nav)
}
