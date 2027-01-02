// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/contentsync"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/demo"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/kiosk"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/launcher"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/rigcheck"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/wsclient"
)

// agentVersion can be overridden at build time via:
// go build -ldflags "-X main.agentVersion=0.2.0" ./cmd/openpit-agent
var agentVersion = "0.1.0"

func isValidSim(id protocol.SimID) bool {
	for _, candidate := range protocol.AllSimIDs {
		if id == candidate {
			return true
		}
	}
	return false
}

func main() {
	serverURL := flag.String("server", "http://127.0.0.1:4100", "OpenPit venue server base URL")
	rigIDFlag := flag.String("rig-id", "", "Rig identifier (or OPENPIT_RIG_ID env var)")
	tokenFlag := flag.String("token", "", "Rig authentication token for X-Rig-Token (or OPENPIT_RIG_TOKEN env var)")
	simFlag := flag.String("sim", "ac", "Default simulator ID (ac, acc, iracing, ams2, rf2, lmu, ac-evo)")
	kioskURL := flag.String("kiosk-url", "", "Optional kiosk browser URL to open at startup")
	acDir := flag.String("ac-dir", "", "Assetto Corsa Documents directory for race.ini generation")
	syncContentDir := flag.String("sync-content-dir", "", "Local content root directory (<dir>/{car,track,csp,app}) for LAN content sync")
	syncOnly := flag.Bool("sync-only", false, "Run LAN content sync into --sync-content-dir, print JSON report, and exit")
	syncDelete := flag.Bool("sync-delete", false, "Delete local files absent from server manifest during LAN content sync")
	demoMode := flag.Bool("demo", false, "Emit synthetic Monza telemetry and lap completions without a running sim")
	checkOnly := flag.Bool("check-only", false, "Run rig pre-flight health checks, print JSON, and exit")
	showVersion := flag.Bool("version", false, "Print agent version and exit")
	hz := flag.Int("hz", 10, "Telemetry publish rate in Hz (1..60)")
	flag.Parse()

	if *showVersion {
		fmt.Printf("openpit-agent %s\n", agentVersion)
		return
	}

	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))

	token := *tokenFlag
	if token == "" {
		token = os.Getenv("OPENPIT_RIG_TOKEN")
	}

	ctx, stopSignals := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stopSignals()

	if *syncOnly {
		if *syncContentDir == "" {
			logger.Error("--sync-content-dir is required when using --sync-only")
			os.Exit(2)
		}
		report, err := contentsync.Sync(ctx, contentsync.Config{
			ServerURL:     *serverURL,
			RigToken:      token,
			TargetDir:     *syncContentDir,
			DeleteRemoved: *syncDelete,
		})
		if err != nil {
			logger.Error("LAN content sync failed", "err", err)
			os.Exit(1)
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(report); err != nil {
			logger.Error("encode sync report", "err", err)
			os.Exit(1)
		}
		return
	}

	rigID := *rigIDFlag
	if rigID == "" {
		rigID = os.Getenv("OPENPIT_RIG_ID")
	}
	if rigID == "" {
		if *demoMode {
			rigID = "rig-demo-1"
		} else if *checkOnly {
			rigID = "rig-check"
		} else {
			logger.Error("--rig-id (or OPENPIT_RIG_ID) is required")
			os.Exit(2)
		}
	}

	simID := protocol.SimID(*simFlag)
	if !isValidSim(simID) {
		logger.Error("invalid --sim value", "sim", *simFlag, "allowed", protocol.AllSimIDs)
		os.Exit(2)
	}
	if *hz < 1 || *hz > 60 {
		logger.Error("invalid --hz value: must be between 1 and 60", "hz", *hz)
		os.Exit(2)
	}

	simPaths := map[protocol.SimID]string{}
	if *acDir != "" {
		simPaths[protocol.SimAC] = *acDir
	}
	checker := rigcheck.New(rigcheck.Config{
		RigID:     rigID,
		ServerURL: *serverURL,
		DiskPath:  ".",
		SimPaths:  simPaths,
	})

	if *checkOnly {
		res := checker.Check(ctx)
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(res); err != nil {
			logger.Error("encode check result", "err", err)
			os.Exit(1)
		}
		if res.Status == protocol.RigCheckNotReady {
			os.Exit(1)
		}
		return
	}

	if *syncContentDir != "" {
		report, err := contentsync.Sync(ctx, contentsync.Config{
			ServerURL:     *serverURL,
			RigToken:      token,
			TargetDir:     *syncContentDir,
			DeleteRemoved: *syncDelete,
		})
		if err != nil {
			logger.Warn("startup LAN content sync failed; continuing agent startup", "err", err)
		} else {
			logger.Info("startup LAN content sync complete",
				"manifestHash", report.ManifestHash,
				"filesUpdated", report.FilesUpdated,
				"filesDeleted", report.FilesDeleted,
				"bytesDownloaded", report.BytesDownloaded,
			)
		}
	}

	supervisor := kiosk.NewSupervisor(kiosk.Config{
		WindowTitle: "OpenPit Kiosk",
		Logger:      logger,
	})
	if *kioskURL != "" {
		if err := supervisor.OpenKioskBrowser(*kioskURL); err != nil {
			logger.Warn("failed to open kiosk browser", "url", *kioskURL, "err", err)
		}
	}

	rigLauncher := launcher.New(nil, launcher.Config{
		ACDocumentsDir: *acDir,
	})

	memReader := shm.NewPlatformReader()
	defer func() {
		_ = memReader.Close()
	}()
	registry := decoders.NewRegistry(memReader, "")

	demoGen := demo.New(demo.Config{
		RigID:     rigID,
		Sim:       simID,
		TrackSlug: "monza",
		CarSlug:   "ks_ferrari_488_gt3",
		SessionID: "demo-" + rigID,
	})
	var demoRunning atomic.Bool
	demoRunning.Store(*demoMode)

	inputBridge := kiosk.NewInputBridge(rigID, kiosk.DefaultButtonMapping(), 16)

	var client *wsclient.Client
	client = wsclient.New(wsclient.Config{
		ServerURL:     *serverURL,
		RigID:         rigID,
		Token:         token,
		AgentVersion:  agentVersion,
		SimsAvailable: protocol.AllSimIDs,
		TelemetryHz:   *hz,
		Logger:        logger,
		StatusFunc: func() (protocol.RigStatus, *protocol.SimID) {
			snap := rigLauncher.State()
			if snap.Active {
				s := snap.Sim
				return snap.Status, &s
			}
			if demoRunning.Load() {
				s := simID
				return protocol.RigStatusDemo, &s
			}
			return protocol.RigStatusIdle, nil
		},
		OnMessage: func(msgCtx context.Context, msg *protocol.ServerToRigMessage) {
			handleServerMessage(ctx, msgCtx, logger, client, rigLauncher, supervisor, checker, demoGen, &demoRunning, msg)
		},
		OnConnect: func(connCtx context.Context) {
			go func() {
				res := checker.Check(connCtx)
				_ = client.SendCheck(res)
			}()
		},
	})

	var wg sync.WaitGroup
	wg.Add(2)

	// Forward debounced kiosk button navigation events.
	go func() {
		defer wg.Done()
		for {
			select {
			case <-ctx.Done():
				return
			case nav, ok := <-inputBridge.Events():
				if !ok {
					return
				}
				_ = client.SendInputNav(nav)
			}
		}
	}()

	// Poll telemetry (active sim session or demo generator) and enforce session clock expiration.
	go func() {
		defer wg.Done()
		interval := time.Duration(float64(time.Second) / float64(*hz))
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		lastTick := time.Now()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				dt := now.Sub(lastTick)
				lastTick = now

				if sid, expired, err := rigLauncher.EnforceClock(ctx, now); expired {
					if err != nil {
						logger.Warn("clock expiry termination error", "sessionId", sid, "err", err)
					}
					if err := supervisor.RestoreForeground(); err != nil {
						logger.Warn("restore kiosk foreground failed", "err", err)
					}
					_ = client.SendSessionState(&sid, protocol.RigStatusIdle, nil, "session clock expired")
				}

				snap := rigLauncher.State()
				if snap.Active && snap.Sim != "" {
					frame, err := registry.Decode(snap.Sim, rigID, now.UnixMilli())
					if err == nil && frame != nil {
						_ = client.SendTelemetry(*frame)
					}
					continue
				}

				if demoRunning.Load() {
					frame, lap := demoGen.Step(dt, now.UnixMilli())
					_ = client.SendTelemetry(frame)
					if lap != nil {
						sid := lap.SessionID
						_ = client.SendLapCompleted(&sid, *lap)
					}
				}
			}
		}
	}()

	logger.Info("openpit-agent starting",
		"rigId", rigID,
		"server", *serverURL,
		"sim", simID,
		"demo", *demoMode,
		"hz", *hz,
	)

	err := client.Run(ctx)
	wg.Wait()
	_ = inputBridge.Close()

	if err != nil && !errors.Is(err, context.Canceled) {
		logger.Error("agent exited with error", "err", err)
		os.Exit(1)
	}
	logger.Info("openpit-agent stopped")
}

func handleServerMessage(
	agentCtx context.Context,
	msgCtx context.Context,
	logger *slog.Logger,
	client *wsclient.Client,
	rigLauncher *launcher.Launcher,
	supervisor kiosk.WindowSupervisor,
	checker *rigcheck.Checker,
	demoGen *demo.Generator,
	demoRunning *atomic.Bool,
	msg *protocol.ServerToRigMessage,
) {
	switch msg.Type {
	case "server.welcome":
		if msg.Welcome != nil {
			logger.Info("connected to venue server",
				"rigId", msg.Welcome.RigID,
				"serverVersion", msg.Welcome.ServerVersion,
				"launcherPolicy", msg.Welcome.LauncherPolicy,
			)
		}
	case "rig.launch":
		if msg.Launch == nil {
			return
		}
		cmd := *msg.Launch
		demoRunning.Store(false)
		spec, err := rigLauncher.Launch(agentCtx, cmd)
		sid := cmd.SessionID
		sim := cmd.Sim
		if err != nil {
			logger.Error("rig.launch failed", "sessionId", sid, "sim", sim, "err", err)
			_ = client.SendSessionState(&sid, protocol.RigStatusIdle, &sim, err.Error())
			return
		}
		if err := supervisor.HideForSim(); err != nil {
			logger.Warn("kiosk hide failed", "err", err)
		}
		logger.Info("session launched", "sessionId", sid, "sim", sim, "name", spec.Name, "uri", spec.URI)
		_ = client.SendSessionState(&sid, protocol.RigStatusWaitingStart, &sim, "launched")
	case "rig.start_clock":
		if msg.StartClock == nil {
			return
		}
		if err := rigLauncher.StartClock(*msg.StartClock); err != nil {
			logger.Warn("rig.start_clock failed", "err", err)
			return
		}
		snap := rigLauncher.State()
		sid := snap.SessionID
		sim := snap.Sim
		_ = client.SendSessionState(&sid, protocol.RigStatusRunning, &sim, "clock started")
	case "rig.extend_time":
		if msg.ExtendTime == nil {
			return
		}
		if err := rigLauncher.ExtendTime(*msg.ExtendTime); err != nil {
			logger.Warn("rig.extend_time failed", "err", err)
		}
	case "rig.pause":
		if msg.Pause == nil {
			return
		}
		if err := rigLauncher.Pause(*msg.Pause); err != nil {
			logger.Warn("rig.pause failed", "err", err)
			return
		}
		snap := rigLauncher.State()
		sid := snap.SessionID
		sim := snap.Sim
		_ = client.SendSessionState(&sid, protocol.RigStatusPaused, &sim, msg.Pause.Reason)
	case "rig.resume":
		if msg.Resume == nil {
			return
		}
		if err := rigLauncher.Resume(*msg.Resume); err != nil {
			logger.Warn("rig.resume failed", "err", err)
			return
		}
		snap := rigLauncher.State()
		sid := snap.SessionID
		sim := snap.Sim
		_ = client.SendSessionState(&sid, protocol.RigStatusRunning, &sim, "resumed")
	case "rig.end_session":
		if msg.EndSession == nil {
			return
		}
		sid := msg.EndSession.SessionID
		if err := rigLauncher.EndSession(agentCtx, *msg.EndSession); err != nil {
			logger.Warn("rig.end_session failed", "err", err)
			return
		}
		if err := supervisor.RestoreForeground(); err != nil {
			logger.Warn("kiosk restore failed", "err", err)
		}
		_ = client.SendSessionState(&sid, protocol.RigStatusIdle, nil, msg.EndSession.Reason)
	case "rig.run_check":
		go func() {
			res := checker.Check(msgCtx)
			_ = client.SendCheck(res)
		}()
	case "rig.message":
		if msg.Message != nil {
			logger.Info("venue message", "level", msg.Message.Level, "text", msg.Message.Text, "durationMs", msg.Message.DurationMs)
		}
	case "rig.demo_control":
		if msg.DemoControl == nil {
			return
		}
		switch msg.DemoControl.Action {
		case "start":
			demoGen.SetSimAndTrack(msg.DemoControl.Sim, msg.DemoControl.TrackSlug)
			demoRunning.Store(true)
			logger.Info("demo mode started", "sim", msg.DemoControl.Sim, "track", msg.DemoControl.TrackSlug)
		case "stop":
			demoRunning.Store(false)
			logger.Info("demo mode stopped")
		case "reset":
			demoGen.Reset()
			demoGen.SetSimAndTrack(msg.DemoControl.Sim, msg.DemoControl.TrackSlug)
			logger.Info("demo mode reset")
		}
	}
}
