// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package main

import (
	"context"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/demo"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/launcher"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/rigcheck"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/wsclient"
)

type captureHandle struct {
	waitCh chan error
}

func (h *captureHandle) Wait() error      { return <-h.waitCh }
func (h *captureHandle) Terminate() error { h.waitCh <- nil; return nil }
func (h *captureHandle) Kill() error      { h.waitCh <- nil; return nil }

type captureRunner struct {
	mu      sync.Mutex
	lastCtx context.Context
}

func (r *captureRunner) Start(ctx context.Context, _ string, _ []string, _ []string) (launcher.ProcessHandle, error) {
	r.mu.Lock()
	r.lastCtx = ctx
	r.mu.Unlock()
	return &captureHandle{waitCh: make(chan error, 1)}, nil
}

type spySupervisor struct {
	hideCalls    int
	restoreCalls int
}

func (s *spySupervisor) HideForSim() error          { s.hideCalls++; return nil }
func (s *spySupervisor) RestoreForeground() error   { s.restoreCalls++; return nil }
func (s *spySupervisor) OpenKioskBrowser(string) error { return nil }

func TestHandleServerMessageUsesAgentCtxAndGuardsEndSessionError(t *testing.T) {
	agentCtx, cancelAgent := context.WithCancel(context.Background())
	defer cancelAgent()
	connCtx, cancelConn := context.WithCancel(context.Background())

	runner := &captureRunner{}
	rigLauncher := launcher.New(runner, launcher.Config{GOOS: "linux", StopTimeout: 20 * time.Millisecond})
	sup := &spySupervisor{}
	checker := rigcheck.New(rigcheck.Config{RigID: "rig-1", ServerURL: "http://127.0.0.1:1"})
	demoGen := demo.New(demo.Config{RigID: "rig-1"})
	client := wsclient.New(wsclient.Config{ServerURL: "http://127.0.0.1:1", RigID: "rig-1"})
	var demoRunning atomic.Bool
	logger := slog.Default()

	handleServerMessage(agentCtx, connCtx, logger, client, rigLauncher, sup, checker, demoGen, &demoRunning, nil, "rig-1", &protocol.ServerToRigMessage{
		Type: "rig.launch",
		Launch: &protocol.RigLaunchCommand{
			Type:            "rig.launch",
			SessionID:       "sess-active",
			Sim:             protocol.SimACC,
			TrackSlug:       "monza",
			CarSlug:         "gt3",
			SessionMode:     protocol.SessionModePractice,
			DurationMinutes: 10,
		},
	})

	// Dropping the WebSocket connection must NOT cancel the simulator process context.
	cancelConn()
	runner.mu.Lock()
	launchCtx := runner.lastCtx
	runner.mu.Unlock()
	if launchCtx == nil {
		t.Fatal("expected launcher to start process")
	}
	if err := launchCtx.Err(); err != nil {
		t.Fatalf("dropping WS connCtx canceled running sim context: %v", err)
	}

	// Mismatched rig.end_session must NOT restore kiosk foreground or stop active session.
	handleServerMessage(agentCtx, context.Background(), logger, client, rigLauncher, sup, checker, demoGen, &demoRunning, nil, "rig-1", &protocol.ServerToRigMessage{
		Type: "rig.end_session",
		EndSession: &protocol.RigEndSessionCommand{
			Type:      "rig.end_session",
			SessionID: "sess-wrong",
		},
	})
	if sup.restoreCalls != 0 {
		t.Fatalf("RestoreForeground called %d times on mismatched end_session, want 0", sup.restoreCalls)
	}
	if snap := rigLauncher.State(); !snap.Active || snap.SessionID != "sess-active" {
		t.Fatalf("mismatched end_session altered active session: %+v", snap)
	}

	// Clean teardown.
	handleServerMessage(agentCtx, context.Background(), logger, client, rigLauncher, sup, checker, demoGen, &demoRunning, nil, "rig-1", &protocol.ServerToRigMessage{
		Type: "rig.end_session",
		EndSession: &protocol.RigEndSessionCommand{
			Type:      "rig.end_session",
			SessionID: "sess-active",
		},
	})
	if sup.restoreCalls != 1 {
		t.Fatalf("RestoreForeground called %d times on matching end_session, want 1", sup.restoreCalls)
	}
}
