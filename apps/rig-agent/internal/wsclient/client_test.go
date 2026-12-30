// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package wsclient

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

func TestBuildWSURL(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"http://127.0.0.1:4100", "ws://127.0.0.1:4100/ws/rig"},
		{"http://127.0.0.1:4100/", "ws://127.0.0.1:4100/ws/rig"},
		{"https://venue.example.com/api", "wss://venue.example.com/api/ws/rig"},
		{"ws://localhost:4100/ws/rig", "ws://localhost:4100/ws/rig"},
		{"wss://localhost:4100", "wss://localhost:4100/ws/rig"},
	}
	for _, tc := range cases {
		got, err := BuildWSURL(tc.in)
		if err != nil {
			t.Fatalf("BuildWSURL(%q) error: %v", tc.in, err)
		}
		if got != tc.want {
			t.Fatalf("BuildWSURL(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
	for _, bad := range []string{"", "http://", "ws:///ws/rig", "ftp://localhost:4100"} {
		if _, err := BuildWSURL(bad); err == nil {
			t.Fatalf("expected BuildWSURL(%q) to fail", bad)
		}
	}
}

func TestShouldResetBackoffRequiresStableUptime(t *testing.T) {
	if shouldResetBackoff(4*time.Second, 5*time.Second) {
		t.Fatal("must not reset backoff before minimum stable uptime")
	}
	if !shouldResetBackoff(5*time.Second, 5*time.Second) {
		t.Fatal("should reset backoff once stable uptime is reached")
	}
}

func TestSendTelemetryDoesNotUpdateLastSentWhenQueueFull(t *testing.T) {
	now := time.Date(2026, 12, 30, 1, 0, 0, 0, time.UTC)
	c := New(Config{
		ServerURL:   "http://127.0.0.1:4100",
		RigID:       "rig-1",
		TelemetryHz: 10,
		Now:         func() time.Time { return now },
	})
	outbox := make(chan []byte, 1)
	outbox <- []byte("busy")
	c.mu.Lock()
	c.outbox = outbox
	c.mu.Unlock()

	frame := protocol.TelemetryFrame{
		RigID: "rig-1", Sim: protocol.SimAC, TimestampMs: now.UnixMilli(),
		TrackSlug: "monza", CarSlug: "gt3", IsValidLap: true, Flags: []string{},
	}
	if err := c.SendTelemetry(frame); !errors.Is(err, ErrQueueFull) {
		t.Fatalf("expected ErrQueueFull, got %v", err)
	}
	// Drain queue and retry at the exact same timestamp; must succeed because failed send did not record lastTelemetrySent.
	<-outbox
	if err := c.SendTelemetry(frame); err != nil {
		t.Fatalf("expected retry after ErrQueueFull to succeed, got %v", err)
	}
}

func TestClientRoundTripHeaderHelloInboundAndReconnect(t *testing.T) {
	const wantToken = "secret-rig-token"

	var conns atomic.Int32
	var telemetryCount atomic.Int32
	gotToken := make(chan string, 4)
	gotHello := make(chan protocol.RigHello, 4)
	gotHeartbeat := make(chan protocol.RigHeartbeat, 4)
	gotTelemetry := make(chan protocol.RigTelemetry, 8)
	gotLaunch := make(chan *protocol.RigLaunchCommand, 2)
	reconnected := make(chan struct{}, 2)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/ws/rig" {
			http.NotFound(w, r)
			return
		}
		select {
		case gotToken <- r.Header.Get("X-Rig-Token"):
		default:
		}

		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Errorf("websocket.Accept: %v", err)
			return
		}
		defer c.CloseNow()

		attempt := conns.Add(1)
		ctx := r.Context()

		// Read hello from client.
		_, data, err := c.Read(ctx)
		if err != nil {
			return
		}
		var hello protocol.RigHello
		if err := json.Unmarshal(data, &hello); err != nil {
			t.Errorf("unmarshal hello: %v", err)
			return
		}
		select {
		case gotHello <- hello:
		default:
		}

		if attempt == 1 {
			launchJSON := `{"type":"rig.launch","sessionId":"s-1","sim":"ac","trackSlug":"monza","carSlug":"gt3","sessionMode":"practice","durationMinutes":15}`
			if err := c.Write(ctx, websocket.MessageText, []byte(launchJSON)); err != nil {
				return
			}
			// Read heartbeat/telemetry until timeout or close, then drop connection to force reconnect.
			readCtx, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
			defer cancel()
			for {
				_, raw, err := c.Read(readCtx)
				if err != nil {
					break
				}
				var env struct {
					Type string `json:"type"`
				}
				if json.Unmarshal(raw, &env) != nil {
					continue
				}
				switch env.Type {
				case "rig.heartbeat":
					var hb protocol.RigHeartbeat
					if json.Unmarshal(raw, &hb) == nil {
						select {
						case gotHeartbeat <- hb:
						default:
						}
					}
				case "rig.telemetry":
					var tel protocol.RigTelemetry
					if json.Unmarshal(raw, &tel) == nil {
						telemetryCount.Add(1)
						select {
						case gotTelemetry <- tel:
						default:
						}
					}
				}
			}
			_ = c.Close(websocket.StatusGoingAway, "simulated drop")
			return
		}

		// Second connection confirms reconnect worked.
		reconnected <- struct{}{}
		<-ctx.Done()
	}))
	defer srv.Close()

	client := New(Config{
		ServerURL:         srv.URL,
		RigID:             "rig-1",
		Token:             wantToken,
		AgentVersion:      "0.1.0-test",
		SimsAvailable:     []protocol.SimID{protocol.SimAC, protocol.SimACC},
		HeartbeatInterval: 40 * time.Millisecond,
		TelemetryHz:       10,
		InitialBackoff:    20 * time.Millisecond,
		MaxBackoff:        100 * time.Millisecond,
		StatusFunc: func() (protocol.RigStatus, *protocol.SimID) {
			s := protocol.SimAC
			return protocol.RigStatusIdle, &s
		},
		OnMessage: func(_ context.Context, msg *protocol.ServerToRigMessage) {
			if msg.Launch != nil {
				gotLaunch <- msg.Launch
			}
		},
	})

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- client.Run(ctx)
	}()

	select {
	case tok := <-gotToken:
		if tok != wantToken {
			t.Fatalf("X-Rig-Token = %q, want %q", tok, wantToken)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for X-Rig-Token header")
	}

	select {
	case h := <-gotHello:
		if h.Type != "rig.hello" || h.RigID != "rig-1" || len(h.SimsAvailable) != 2 {
			t.Fatalf("unexpected hello: %+v", h)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for rig.hello")
	}

	select {
	case cmd := <-gotLaunch:
		if cmd.SessionID != "s-1" || cmd.Sim != protocol.SimAC || cmd.TrackSlug != "monza" {
			t.Fatalf("unexpected rig.launch command: %+v", cmd)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for rig.launch")
	}

	// Send two rapid telemetry frames; at 10Hz (100ms) only one should send immediately.
	frame := protocol.TelemetryFrame{
		RigID:        "rig-1",
		Sim:          protocol.SimAC,
		TimestampMs:  time.Now().UnixMilli(),
		TrackSlug:    "monza",
		CarSlug:      "gt3",
		SpeedKmh:     210,
		RPM:          7200,
		Gear:         4,
		Throttle:     1,
		IsValidLap:   true,
		Flags:        []string{},
	}
	if err := client.SendTelemetry(frame); err != nil {
		t.Fatalf("SendTelemetry #1 failed: %v", err)
	}
	if err := client.SendTelemetry(frame); err != nil {
		t.Fatalf("SendTelemetry #2 failed: %v", err)
	}

	select {
	case <-gotHeartbeat:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for rig.heartbeat")
	}

	select {
	case <-gotTelemetry:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for rig.telemetry")
	}

	select {
	case <-reconnected:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for reconnect after server drop")
	}

	if got := telemetryCount.Load(); got != 1 {
		t.Fatalf("telemetryCount = %d, want 1 (10Hz pacing)", got)
	}

	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Run returned %v, want context.Canceled", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for client.Run shutdown")
	}
}
