// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package launcher

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

type fakeHandle struct {
	mu         sync.Mutex
	terminated int
	killed     int
	waitCh     chan error
	ignoreTerm bool
	closed     bool
}

func newFakeHandle(ignoreTerm bool) *fakeHandle {
	return &fakeHandle{
		waitCh:     make(chan error, 1),
		ignoreTerm: ignoreTerm,
	}
}

func (f *fakeHandle) Wait() error {
	return <-f.waitCh
}

func (f *fakeHandle) Terminate() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.terminated++
	if !f.ignoreTerm && !f.closed {
		f.closed = true
		f.waitCh <- nil
	}
	return nil
}

func (f *fakeHandle) Kill() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.killed++
	if !f.closed {
		f.closed = true
		f.waitCh <- errors.New("killed")
	}
	return nil
}

type fakeRunner struct {
	mu         sync.Mutex
	calls      []startCall
	ignoreTerm bool
	lastHandle *fakeHandle
	startErr   error
}

type startCall struct {
	name string
	args []string
	env  []string
}

func (r *fakeRunner) Start(_ context.Context, name string, args []string, env []string) (ProcessHandle, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.startErr != nil {
		return nil, r.startErr
	}
	argsCopy := append([]string(nil), args...)
	envCopy := append([]string(nil), env...)
	r.calls = append(r.calls, startCall{name: name, args: argsCopy, env: envCopy})
	h := newFakeHandle(r.ignoreTerm)
	r.lastHandle = h
	return h, nil
}

func ptrStr(s string) *string { return &s }
func ptrInt(i int) *int       { return &i }
func ptrBool(b bool) *bool    { return &b }

func TestBuildLaunchCommandACWritesSanitizedRaceINI(t *testing.T) {
	tmpDir := t.TempDir()
	req := protocol.ServerToRigMessage{
		Type: "rig.launch",
		Launch: &protocol.RigLaunchCommand{
			Type:              "rig.launch",
			SessionID:         "sess-1",
			Sim:               protocol.SimAC,
			TrackSlug:         "monza\r\n[INJECTED]\nEVIL=1",
			CarSlug:           "ks_ferrari_488_gt3\r\nEXTRA=bad",
			SessionMode:       protocol.SessionModeHotlap,
			DurationMinutes:   20,
			DriverDisplayName: ptrStr("Alice\r\n[REMOTE]\r\nPASSWORD=hacked\x00"),
			FixedSetup:        ptrBool(true),
			AssistsAllowed:    ptrBool(false),
		},
	}

	spec, err := BuildLaunchCommand(req, Config{
		ACDocumentsDir: tmpDir,
		ACExePath:      `C:\Games\AssettoCorsa\acs.exe`,
		GOOS:           "windows",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	expectedPath := filepath.Join(tmpDir, "cfg", "race.ini")
	if spec.ConfigFilePath != expectedPath {
		t.Fatalf("ConfigFilePath = %q, want %q", spec.ConfigFilePath, expectedPath)
	}
	data, err := os.ReadFile(expectedPath)
	if err != nil {
		t.Fatalf("read race.ini: %v", err)
	}
	ini := string(data)

	for _, line := range strings.Split(ini, "\n") {
		if strings.HasPrefix(line, "[INJECTED]") ||
			strings.HasPrefix(line, "EVIL=") ||
			strings.HasPrefix(line, "EXTRA=") ||
			line == "PASSWORD=hacked" {
			t.Fatalf("race.ini contains injected section or key line %q:\n%s", line, ini)
		}
	}
	if strings.ContainsRune(ini, '\r') || strings.ContainsRune(ini, '\x00') {
		t.Fatalf("race.ini contains raw CR or NUL byte:\n%q", ini)
	}
	if !strings.Contains(ini, "FIXED_SETUP=1") {
		t.Fatalf("expected FIXED_SETUP=1 in race.ini:\n%s", ini)
	}
	if !strings.Contains(ini, "SPAWN_SET=HOTLAP_START") {
		t.Fatalf("expected SPAWN_SET=HOTLAP_START in race.ini:\n%s", ini)
	}
	if !strings.Contains(ini, "ABS=0") || !strings.Contains(ini, "TRACTION_CONTROL=0") {
		t.Fatalf("expected assists disabled in race.ini:\n%s", ini)
	}
	if spec.Name != `C:\Games\AssettoCorsa\acs.exe` {
		t.Fatalf("spec.Name = %q, want acs.exe path", spec.Name)
	}
}

func TestBuildLaunchCommandACContentManagerURI(t *testing.T) {
	req := protocol.ServerToRigMessage{
		Type: "rig.launch",
		Launch: &protocol.RigLaunchCommand{
			Type:            "rig.launch",
			SessionID:       "sess-cm",
			Sim:             protocol.SimAC,
			TrackSlug:       "monza",
			CarSlug:         "ks_porsche_911_gt3_r",
			SessionMode:     protocol.SessionModeRaceGroup,
			DurationMinutes: 30,
			ServerHost:      ptrStr("192.168.1.50"),
			ServerPort:      ptrInt(8081),
		},
	}

	spec, err := BuildLaunchCommand(req, Config{GOOS: "windows"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	wantURI := "acmanager://race/online/join?ip=192.168.1.50&httpPort=8081"
	if spec.URI != wantURI {
		t.Fatalf("URI = %q, want %q", spec.URI, wantURI)
	}
	if spec.Name != "rundll32.exe" || len(spec.Args) != 2 || spec.Args[1] != wantURI {
		t.Fatalf("unexpected launch command: name=%q args=%v", spec.Name, spec.Args)
	}

	encoded, err := BuildContentManagerJoinURI("venue host.local", 8082, "p@ss word&x=1")
	if err != nil {
		t.Fatalf("BuildContentManagerJoinURI error: %v", err)
	}
	wantEncoded := "acmanager://race/online/join?ip=venue%20host.local&httpPort=8082&password=p%40ss%20word%26x%3D1"
	if encoded != wantEncoded {
		t.Fatalf("encoded URI = %q, want %q", encoded, wantEncoded)
	}
}

func TestBuildLaunchCommandSteamURIs(t *testing.T) {
	cases := []struct {
		sim   protocol.SimID
		appID string
	}{
		{protocol.SimAC, "244210"},
		{protocol.SimACC, "805550"},
		{protocol.SimAMS2, "1066890"},
		{protocol.SimRF2, "365960"},
		{protocol.SimLMU, "2399420"},
		{protocol.SimACEvo, "3058630"},
	}

	for _, tc := range cases {
		t.Run(string(tc.sim), func(t *testing.T) {
			req := protocol.ServerToRigMessage{
				Type: "rig.launch",
				Launch: &protocol.RigLaunchCommand{
					Type:            "rig.launch",
					SessionID:       "sess-" + string(tc.sim),
					Sim:             tc.sim,
					TrackSlug:       "monza",
					CarSlug:         "gt3",
					SessionMode:     protocol.SessionModePractice,
					DurationMinutes: 15,
				},
			}
			spec, err := BuildLaunchCommand(req, Config{GOOS: "linux"})
			if err != nil {
				t.Fatalf("unexpected error for %s: %v", tc.sim, err)
			}
			wantURI := "steam://rungameid/" + tc.appID
			if spec.URI != wantURI {
				t.Fatalf("sim %s URI = %q, want %q", tc.sim, spec.URI, wantURI)
			}
			if spec.Name != "xdg-open" || len(spec.Args) != 1 || spec.Args[0] != wantURI {
				t.Fatalf("unexpected linux URI opener: name=%q args=%v", spec.Name, spec.Args)
			}
		})
	}
}

func TestBuildLaunchCommandIRacingOfflineAndCloudChecks(t *testing.T) {
	missingURL := protocol.ServerToRigMessage{
		Type: "rig.launch",
		Launch: &protocol.RigLaunchCommand{
			Type:            "rig.launch",
			SessionID:       "sess-ir-1",
			Sim:             protocol.SimIRacing,
			TrackSlug:       "spa",
			CarSlug:         "ferrari_296_gt3",
			SessionMode:     protocol.SessionModePractice,
			DurationMinutes: 20,
		},
	}
	if _, err := BuildLaunchCommand(missingURL, Config{GOOS: "windows"}); err == nil {
		t.Fatal("expected error when iRacing joinUri is missing")
	} else if !strings.Contains(strings.ToLower(err.Error()), "offline") {
		t.Fatalf("expected actionable offline message, got: %v", err)
	}

	withURL := protocol.ServerToRigMessage{
		Type: "rig.launch",
		Launch: &protocol.RigLaunchCommand{
			Type:            "rig.launch",
			SessionID:       "sess-ir-2",
			Sim:             protocol.SimIRacing,
			TrackSlug:       "spa",
			CarSlug:         "ferrari_296_gt3",
			SessionMode:     protocol.SessionModePractice,
			DurationMinutes: 20,
			JoinURI:         ptrStr("iracing://launch?session=12345"),
		},
	}
	if _, err := BuildLaunchCommand(withURL, Config{OfflineMode: true, GOOS: "windows"}); err == nil {
		t.Fatal("expected error when iRacing launched in offline mode")
	}

	spec, err := BuildLaunchCommand(withURL, Config{OfflineMode: false, GOOS: "windows"})
	if err != nil {
		t.Fatalf("unexpected error for valid online iRacing launch: %v", err)
	}
	if spec.URI != "iracing://launch?session=12345" {
		t.Fatalf("URI = %q, want iracing://launch?session=12345", spec.URI)
	}
}

func TestBuildLaunchCommandRejectsUnsafeJoinURI(t *testing.T) {
	req := protocol.ServerToRigMessage{
		Type: "rig.launch",
		Launch: &protocol.RigLaunchCommand{
			Type:            "rig.launch",
			SessionID:       "sess-bad-uri",
			Sim:             protocol.SimACC,
			TrackSlug:       "monza",
			CarSlug:         "gt3",
			SessionMode:     protocol.SessionModePractice,
			DurationMinutes: 10,
			JoinURI:         ptrStr("file:///etc/passwd"),
		},
	}
	if _, err := BuildLaunchCommand(req, Config{GOOS: "linux"}); err == nil {
		t.Fatal("expected error for unsafe joinUri scheme")
	}
}

func TestLauncherLifecycleAndGracefulEndSession(t *testing.T) {
	runner := &fakeRunner{}
	l := New(runner, Config{
		GOOS:        "linux",
		StopTimeout: 50 * time.Millisecond,
	})

	cmd := protocol.RigLaunchCommand{
		Type:            "rig.launch",
		SessionID:       "sess-life",
		Sim:             protocol.SimACC,
		TrackSlug:       "monza",
		CarSlug:         "ferrari_296_gt3",
		SessionMode:     protocol.SessionModePractice,
		DurationMinutes: 15,
	}
	if _, err := l.Launch(context.Background(), cmd); err != nil {
		t.Fatalf("Launch failed: %v", err)
	}
	h := runner.lastHandle
	snap := l.State()
	if !snap.Active || snap.Status != protocol.RigStatusWaitingStart || snap.SessionID != "sess-life" {
		t.Fatalf("unexpected snapshot after launch: %+v", snap)
	}

	start := time.Date(2026, 12, 30, 1, 0, 0, 0, time.UTC)
	end := start.Add(15 * time.Minute)
	if err := l.StartClock(protocol.RigStartClockCommand{
		Type:           "rig.start_clock",
		SessionID:      "sess-life",
		ClockStartedAt: start.Format(time.RFC3339),
		ClockEndsAt:    end.Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("StartClock failed: %v", err)
	}
	if l.State().Status != protocol.RigStatusRunning {
		t.Fatalf("expected running status, got %s", l.State().Status)
	}

	if err := l.Pause(protocol.RigPauseCommand{Type: "rig.pause", SessionID: "sess-life"}); err != nil {
		t.Fatalf("Pause failed: %v", err)
	}
	if l.State().Status != protocol.RigStatusPaused {
		t.Fatalf("expected paused status, got %s", l.State().Status)
	}
	if _, expired := l.CheckExpired(end.Add(time.Minute)); expired {
		t.Fatal("paused session must not be marked expired")
	}

	newEnd := end.Add(5 * time.Minute)
	if err := l.Resume(protocol.RigResumeCommand{
		Type:        "rig.resume",
		SessionID:   "sess-life",
		ClockEndsAt: newEnd.Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("Resume failed: %v", err)
	}
	if _, expired := l.CheckExpired(end.Add(time.Minute)); expired {
		t.Fatal("extended session should not be expired yet")
	}
	if _, expired := l.CheckExpired(newEnd); !expired {
		t.Fatal("session should be expired at clockEndsAt")
	}

	if err := l.EndSession(context.Background(), protocol.RigEndSessionCommand{
		Type:          "rig.end_session",
		SessionID:     "sess-life",
		ShowScoreCard: true,
	}); err != nil {
		t.Fatalf("EndSession failed: %v", err)
	}
	h.mu.Lock()
	term, kill := h.terminated, h.killed
	h.mu.Unlock()
	if term != 1 || kill != 0 {
		t.Fatalf("expected graceful Terminate=1 Kill=0, got term=%d kill=%d", term, kill)
	}
	if snap := l.State(); snap.Active || snap.Status != protocol.RigStatusIdle {
		t.Fatalf("expected idle inactive snapshot after end, got %+v", snap)
	}
}

func TestLauncherEndSessionEscalatesToKillOnTimeout(t *testing.T) {
	runner := &fakeRunner{ignoreTerm: true}
	l := New(runner, Config{
		GOOS:        "linux",
		StopTimeout: 30 * time.Millisecond,
	})
	if _, err := l.Launch(context.Background(), protocol.RigLaunchCommand{
		Type:            "rig.launch",
		SessionID:       "sess-stuck",
		Sim:             protocol.SimAMS2,
		TrackSlug:       "monza",
		CarSlug:         "gt3",
		SessionMode:     protocol.SessionModePractice,
		DurationMinutes: 10,
	}); err != nil {
		t.Fatalf("Launch failed: %v", err)
	}
	h := runner.lastHandle
	if err := l.EndSession(context.Background(), protocol.RigEndSessionCommand{
		Type:      "rig.end_session",
		SessionID: "sess-stuck",
	}); err != nil {
		t.Fatalf("EndSession failed: %v", err)
	}
	h.mu.Lock()
	term, kill := h.terminated, h.killed
	h.mu.Unlock()
	if term != 1 || kill != 1 {
		t.Fatalf("expected Terminate=1 Kill=1 escalation, got term=%d kill=%d", term, kill)
	}
}

type immediateExitHandle struct {
	exitErr error
	waitCh  chan error
}

func newImmediateExitHandle(exitErr error) *immediateExitHandle {
	ch := make(chan error, 1)
	ch <- exitErr
	return &immediateExitHandle{exitErr: exitErr, waitCh: ch}
}

func (h *immediateExitHandle) Wait() error      { return <-h.waitCh }
func (h *immediateExitHandle) Terminate() error { return nil }
func (h *immediateExitHandle) Kill() error      { return nil }

type uriExitRunner struct {
	mu      sync.Mutex
	exitErr error
	starts  int
}

func (r *uriExitRunner) Start(_ context.Context, _ string, _ []string, _ []string) (ProcessHandle, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.starts++
	return newImmediateExitHandle(r.exitErr), nil
}

func TestLauncherURIOpenerExitZeroKeepsSessionActive(t *testing.T) {
	runner := &uriExitRunner{exitErr: nil}
	l := New(runner, Config{GOOS: "linux", StopTimeout: 50 * time.Millisecond})

	spec, err := l.Launch(context.Background(), protocol.RigLaunchCommand{
		Type:            "rig.launch",
		SessionID:       "sess-uri-0",
		Sim:             protocol.SimACC,
		TrackSlug:       "monza",
		CarSlug:         "gt3",
		SessionMode:     protocol.SessionModePractice,
		DurationMinutes: 15,
	})
	if err != nil {
		t.Fatalf("Launch failed: %v", err)
	}
	if spec.URI == "" {
		t.Fatal("expected URI launch spec")
	}

	// Give the Wait goroutine time to observe exit status 0.
	time.Sleep(30 * time.Millisecond)

	snap := l.State()
	if !snap.Active || snap.SessionID != "sess-uri-0" || snap.Status != protocol.RigStatusWaitingStart {
		t.Fatalf("URI opener exit 0 must keep session active, got %+v", snap)
	}

	start := time.Date(2026, 12, 30, 1, 0, 0, 0, time.UTC)
	end := start.Add(15 * time.Minute)
	if err := l.StartClock(protocol.RigStartClockCommand{
		Type:           "rig.start_clock",
		SessionID:      "sess-uri-0",
		ClockStartedAt: start.Format(time.RFC3339),
		ClockEndsAt:    end.Format(time.RFC3339),
	}); err != nil {
		t.Fatalf("StartClock failed after URI exit 0: %v", err)
	}
	if err := l.Pause(protocol.RigPauseCommand{Type: "rig.pause", SessionID: "sess-uri-0"}); err != nil {
		t.Fatalf("Pause failed after URI exit 0: %v", err)
	}
	if err := l.Resume(protocol.RigResumeCommand{Type: "rig.resume", SessionID: "sess-uri-0"}); err != nil {
		t.Fatalf("Resume failed after URI exit 0: %v", err)
	}
	if err := l.EndSession(context.Background(), protocol.RigEndSessionCommand{
		Type:      "rig.end_session",
		SessionID: "sess-uri-0",
	}); err != nil {
		t.Fatalf("EndSession failed after URI exit 0: %v", err)
	}
	if snap := l.State(); snap.Active || snap.Status != protocol.RigStatusIdle {
		t.Fatalf("expected idle inactive state after EndSession, got %+v", snap)
	}
}

func TestBuildLaunchCommandRejectsCrossSimIRacingURIAndInvalidPort(t *testing.T) {
	crossSim := protocol.ServerToRigMessage{
		Type: "rig.launch",
		Launch: &protocol.RigLaunchCommand{
			Type:            "rig.launch",
			SessionID:       "sess-cross",
			Sim:             protocol.SimAC,
			TrackSlug:       "monza",
			CarSlug:         "gt3",
			SessionMode:     protocol.SessionModePractice,
			DurationMinutes: 10,
			JoinURI:         ptrStr("iracing://launch?session=99"),
		},
	}
	if _, err := BuildLaunchCommand(crossSim, Config{GOOS: "windows"}); err == nil {
		t.Fatal("expected error when iracing:// joinUri is used on non-iRacing sim")
	}

	for _, badPort := range []int{0, -5, 65536} {
		req := protocol.ServerToRigMessage{
			Type: "rig.launch",
			Launch: &protocol.RigLaunchCommand{
				Type:            "rig.launch",
				SessionID:       "sess-port",
				Sim:             protocol.SimAC,
				TrackSlug:       "monza",
				CarSlug:         "gt3",
				SessionMode:     protocol.SessionModeRaceGroup,
				DurationMinutes: 10,
				ServerHost:      ptrStr("10.0.0.5"),
				ServerPort:      ptrInt(badPort),
			},
		}
		if _, err := BuildLaunchCommand(req, Config{ACExePath: `C:\AC\acs.exe`, GOOS: "windows"}); err == nil {
			t.Fatalf("expected error for invalid ServerPort %d", badPort)
		}
	}
}

func TestLauncherConcurrentLaunchAndEndSession(t *testing.T) {
	runner := &fakeRunner{}
	l := New(runner, Config{GOOS: "linux", StopTimeout: 20 * time.Millisecond})

	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(2)
		go func(idx int) {
			defer wg.Done()
			_, _ = l.Launch(context.Background(), protocol.RigLaunchCommand{
				Type:            "rig.launch",
				SessionID:       "sess-conc",
				Sim:             protocol.SimACC,
				TrackSlug:       "monza",
				CarSlug:         "gt3",
				SessionMode:     protocol.SessionModePractice,
				DurationMinutes: 10,
			})
		}(i)
		go func() {
			defer wg.Done()
			_ = l.EndSession(context.Background(), protocol.RigEndSessionCommand{
				Type:      "rig.end_session",
				SessionID: "sess-conc",
			})
		}()
	}
	wg.Wait()
	_ = l.EndSession(context.Background(), protocol.RigEndSessionCommand{Type: "rig.end_session"})
	if snap := l.State(); snap.Active || snap.Status != protocol.RigStatusIdle {
		t.Fatalf("expected clean idle state after concurrent ops, got %+v", snap)
	}
}

func TestBuildCommandDirectSimExecutable(t *testing.T) {
	spec, err := BuildLaunchCommand(protocol.ServerToRigMessage{
		Type: "rig.launch",
		Launch: &protocol.RigLaunchCommand{
			Type:            "rig.launch",
			SessionID:       "sess-acc-direct",
			Sim:             protocol.SimACC,
			TrackSlug:       "spa",
			CarSlug:         "gt3",
			SessionMode:     protocol.SessionModePractice,
			DurationMinutes: 15,
		},
	}, Config{
		SimExecutables: map[protocol.SimID]string{
			protocol.SimACC: `C:\Games\ACC\AC2-Win64-Shipping.exe`,
		},
	})
	if err != nil {
		t.Fatalf("BuildLaunchCommand ACC direct exe: %v", err)
	}
	if spec.Name != `C:\Games\ACC\AC2-Win64-Shipping.exe` {
		t.Fatalf("expected direct exe path, got %q", spec.Name)
	}
	if spec.URI != "" {
		t.Fatalf("expected empty URI for direct exe launch, got %q", spec.URI)
	}
}

