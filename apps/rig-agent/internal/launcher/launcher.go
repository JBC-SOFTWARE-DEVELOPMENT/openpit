// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package launcher

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

const (
	defaultACHTTPPort  = 8081
	defaultDriverName  = "OpenPit Driver"
	defaultStopTimeout = 3 * time.Second
)

var steamAppIDs = map[protocol.SimID]string{
	protocol.SimAC:    "244210",
	protocol.SimACC:   "805550",
	protocol.SimAMS2:  "1066890",
	protocol.SimRF2:   "365960",
	protocol.SimLMU:   "2399420",
	protocol.SimACEvo: "3058630",
}

// ProcessHandle represents a started sim or URI-launcher process.
type ProcessHandle interface {
	Wait() error
	Terminate() error
	Kill() error
}

// ProcessRunner abstracts process creation so tests run without spawning games.
type ProcessRunner interface {
	Start(ctx context.Context, name string, args []string, env []string) (ProcessHandle, error)
}

type osProcessRunner struct{}

type osProcessHandle struct {
	cmd *exec.Cmd
}

// NewOSProcessRunner returns a ProcessRunner backed by os/exec.
func NewOSProcessRunner() ProcessRunner {
	return osProcessRunner{}
}

func (osProcessRunner) Start(ctx context.Context, name string, args []string, env []string) (ProcessHandle, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	if len(env) > 0 {
		cmd.Env = append(os.Environ(), env...)
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start %s: %w", name, err)
	}
	return &osProcessHandle{cmd: cmd}, nil
}

func (h *osProcessHandle) Wait() error {
	return h.cmd.Wait()
}

func (h *osProcessHandle) Terminate() error {
	if h.cmd.Process == nil {
		return nil
	}
	// On Windows GUI processes ignore SIGINT without a console; returning an
	// error triggers immediate escalation to Kill inside Launcher.stopHandle.
	if runtime.GOOS == "windows" {
		return errors.New("graceful interrupt unsupported on windows")
	}
	return h.cmd.Process.Signal(os.Interrupt)
}

func (h *osProcessHandle) Kill() error {
	if h.cmd.Process == nil {
		return nil
	}
	return h.cmd.Process.Kill()
}

// Config configures launch command generation and process lifecycle management.
type Config struct {
	ACDocumentsDir    string
	ACExePath         string
	SimExecutables    map[protocol.SimID]string
	UseContentManager bool
	OfflineMode       bool
	DefaultDriverName string
	StopTimeout       time.Duration
	GOOS              string
	Now               func() time.Time
}

// CommandSpec describes the resolved launch command and any generated config file.
type CommandSpec struct {
	Sim            protocol.SimID
	Name           string
	Args           []string
	Env            []string
	URI            string
	ConfigFilePath string
	ConfigContent  string
	Notes          string
}

// SessionSnapshot captures the launcher's current session state safely.
type SessionSnapshot struct {
	Active         bool
	SessionID      string
	Sim            protocol.SimID
	Status         protocol.RigStatus
	ClockStartedAt time.Time
	ClockEndsAt    time.Time
	Paused         bool
}

// SteamAppID returns the Steam App ID for supported Steam-launched simulators.
func SteamAppID(sim protocol.SimID) (string, bool) {
	id, ok := steamAppIDs[sim]
	return id, ok
}

// sanitizeINIValue strips CR, LF, NUL, and other ASCII control characters to prevent INI injection.
func sanitizeINIValue(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r < 0x20 || r == 0x7f {
			continue
		}
		b.WriteRune(r)
	}
	return strings.TrimSpace(b.String())
}

func encodeURIComponent(s string) string {
	return strings.ReplaceAll(url.QueryEscape(s), "+", "%20")
}

// BuildContentManagerJoinURI constructs a safe acmanager:// join URI matching @openpit/sim-adapters.
func BuildContentManagerJoinURI(host string, httpPort int, password string) (string, error) {
	if httpPort < 1 || httpPort > 65535 {
		return "", fmt.Errorf("invalid AC HTTP port %d: must be 1..65535", httpPort)
	}
	cleanHost := sanitizeINIValue(host)
	if cleanHost == "" {
		return "", errors.New("AC server host must not be empty")
	}
	base := "acmanager://race/online/join?ip=" + encodeURIComponent(cleanHost) +
		"&httpPort=" + encodeURIComponent(strconv.Itoa(httpPort))
	if password != "" {
		base += "&password=" + encodeURIComponent(password)
	}
	return base, nil
}

func validateSafeURI(raw string, allowedSchemes ...string) (string, error) {
	clean := strings.TrimSpace(raw)
	if clean == "" {
		return "", errors.New("URI must not be empty")
	}
	for _, r := range clean {
		if r < 0x20 || r == 0x7f {
			return "", errors.New("URI contains invalid control characters")
		}
	}
	parsed, err := url.Parse(clean)
	if err != nil {
		return "", fmt.Errorf("parse URI: %w", err)
	}
	scheme := strings.ToLower(parsed.Scheme)
	for _, allowed := range allowedSchemes {
		if scheme == allowed {
			return clean, nil
		}
	}
	return "", fmt.Errorf("unsupported URI scheme %q (allowed: %s)", parsed.Scheme, strings.Join(allowedSchemes, ", "))
}

func uriOpenerCommand(uri, goos string) (string, []string) {
	if goos == "" {
		goos = runtime.GOOS
	}
	switch goos {
	case "windows":
		return "rundll32.exe", []string{"url.dll,FileProtocolHandler", uri}
	case "darwin":
		return "open", []string{uri}
	default:
		return "xdg-open", []string{uri}
	}
}

func resolveACSessionType(mode protocol.SessionMode) int {
	switch mode {
	case protocol.SessionModeHotlap:
		return 4
	case protocol.SessionModeRaceAI, protocol.SessionModeRaceGroup:
		return 3
	default:
		return 1
	}
}

func resolveACSpawnSet(mode protocol.SessionMode) string {
	switch mode {
	case protocol.SessionModeHotlap:
		return "HOTLAP_START"
	case protocol.SessionModeRaceAI, protocol.SessionModeRaceGroup:
		return "START"
	default:
		return "PIT"
	}
}

func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

// GenerateACRaceINI produces a sanitized Assetto Corsa race.ini matching @openpit/sim-adapters.
func GenerateACRaceINI(cmd protocol.RigLaunchCommand, fallbackDriver string) string {
	driver := sanitizeINIValue(fallbackDriver)
	if driver == "" {
		driver = defaultDriverName
	}
	if cmd.DriverDisplayName != nil {
		if d := sanitizeINIValue(*cmd.DriverDisplayName); d != "" {
			driver = d
		}
	}
	track := sanitizeINIValue(cmd.TrackSlug)
	car := sanitizeINIValue(cmd.CarSlug)
	mode := sanitizeINIValue(string(cmd.SessionMode))
	serverHost := ""
	isRemote := false
	if cmd.ServerHost != nil {
		serverHost = sanitizeINIValue(*cmd.ServerHost)
		isRemote = serverHost != ""
	}
	serverPort := 0
	httpPort := 0
	if isRemote {
		serverPort = 9600
		httpPort = defaultACHTTPPort
		if cmd.ServerPort != nil && *cmd.ServerPort > 0 && *cmd.ServerPort <= 65535 {
			httpPort = *cmd.ServerPort
		}
	}
	fixedSetup := false
	if cmd.FixedSetup != nil {
		fixedSetup = *cmd.FixedSetup
	}
	assistsEnabled := true
	if cmd.AssistsAllowed != nil {
		assistsEnabled = *cmd.AssistsAllowed
	}
	aiCount := 0
	if cmd.SessionMode == protocol.SessionModeRaceAI {
		aiCount = 7
	}
	duration := cmd.DurationMinutes
	if duration < 1 {
		duration = 15
	}

	var b strings.Builder
	writeSection := func(name string, kv [][2]string) {
		b.WriteByte('[')
		b.WriteString(name)
		b.WriteString("]\n")
		for _, pair := range kv {
			b.WriteString(pair[0])
			b.WriteByte('=')
			b.WriteString(sanitizeINIValue(pair[1]))
			b.WriteByte('\n')
		}
		b.WriteByte('\n')
	}

	writeSection("BENCHMARK", [][2]string{{"ACTIVE", "0"}})
	writeSection("REMOTE", [][2]string{
		{"ACTIVE", strconv.Itoa(boolToInt(isRemote))},
		{"SERVER_IP", serverHost},
		{"SERVER_PORT", strconv.Itoa(serverPort)},
		{"SERVER_HTTP_PORT", strconv.Itoa(httpPort)},
		{"NAME", driver},
		{"TEAM", ""},
		{"GUID", ""},
		{"REQUESTED_CAR", car},
		{"PASSWORD", ""},
	})
	writeSection("RACE", [][2]string{
		{"TRACK", track},
		{"CONFIG_TRACK", ""},
		{"MODEL", car},
		{"SKIN", ""},
		{"CARS", strconv.Itoa(aiCount + 1)},
		{"AI_LEVEL", "95"},
		{"FIXED_SETUP", strconv.Itoa(boolToInt(fixedSetup))},
		{"PENALTIES", "1"},
		{"DRIFT_MODE", "0"},
		{"RACE_LAPS", "0"},
		{"JUMP_START_PENALTY", "0"},
	})
	writeSection("CAR_0", [][2]string{
		{"SETUP", ""},
		{"SKIN", ""},
		{"MODEL", car},
		{"MODEL_CONFIG", ""},
		{"BALLAST", "0"},
		{"RESTRICTOR", "0"},
		{"DRIVER_NAME", driver},
		{"NATIONALITY", ""},
	})
	writeSection("SESSION_0", [][2]string{
		{"NAME", mode},
		{"DURATION_MINUTES", strconv.Itoa(duration)},
		{"SPAWN_SET", resolveACSpawnSet(cmd.SessionMode)},
		{"TYPE", strconv.Itoa(resolveACSessionType(cmd.SessionMode))},
		{"LAPS", "0"},
	})
	writeSection("DYNAMIC_TRACK", [][2]string{
		{"SESSION_START", "95"},
		{"RANDOMNESS", "2"},
		{"SESSION_TRANSFER", "90"},
		{"LAP_GAIN", "10"},
	})
	writeSection("WEATHER", [][2]string{{"NAME", "3_clear"}})
	writeSection("ASSISTS", [][2]string{
		{"IDEAL_LINE", "0"},
		{"AUTO_BLIP", strconv.Itoa(boolToInt(assistsEnabled))},
		{"STABILITY_CONTROL", "0"},
		{"AUTO_BRAKE", "0"},
		{"AUTO_SHIFTER", "0"},
		{"ABS", strconv.Itoa(boolToInt(assistsEnabled))},
		{"TRACTION_CONTROL", strconv.Itoa(boolToInt(assistsEnabled))},
		{"AUTO_CLUTCH", strconv.Itoa(boolToInt(assistsEnabled))},
		{"VISUALDAMAGE", "1"},
		{"DAMAGE", "100"},
		{"FUEL_RATE", "100"},
		{"TYRE_WEAR", "100"},
		{"TYRE_BLANKETS", "1"},
		{"SLIPSTREAM", "1"},
	})
	return b.String()
}

func writeACRaceINI(docsDir, content string) (string, error) {
	cfgDir := filepath.Join(docsDir, "cfg")
	if err := os.MkdirAll(cfgDir, 0o755); err != nil {
		return "", fmt.Errorf("create AC cfg directory: %w", err)
	}
	target := filepath.Join(cfgDir, "race.ini")
	if err := os.WriteFile(target, []byte(content), 0o644); err != nil {
		return "", fmt.Errorf("write race.ini: %w", err)
	}
	return target, nil
}

// BuildLaunchCommand resolves a rig.launch ServerToRigMessage into a CommandSpec.
// For Assetto Corsa, it also writes a sanitized race.ini into cfg.ACDocumentsDir/cfg/race.ini when set.
func BuildLaunchCommand(req protocol.ServerToRigMessage, cfg Config) (CommandSpec, error) {
	if req.Type != "rig.launch" || req.Launch == nil {
		return CommandSpec{}, fmt.Errorf("expected rig.launch message, got %q", req.Type)
	}
	cmd := *req.Launch
	if cmd.ServerPort != nil && (*cmd.ServerPort < 1 || *cmd.ServerPort > 65535) {
		return CommandSpec{}, fmt.Errorf("invalid serverPort %d: must be 1..65535", *cmd.ServerPort)
	}
	spec := CommandSpec{Sim: cmd.Sim}

	if cmd.Sim == protocol.SimIRacing {
		if cfg.OfflineMode {
			return CommandSpec{}, errors.New("iRacing is not offline-capable (offlineCapable=false): requires an online iRacing cloud hosted session")
		}
		if cmd.JoinURI == nil || strings.TrimSpace(*cmd.JoinURI) == "" {
			return CommandSpec{}, errors.New("iRacing is not offline-capable (offlineCapable=false): missing cloud hosted session joinUri")
		}
		uri, err := validateSafeURI(*cmd.JoinURI, "iracing", "https", "http")
		if err != nil {
			return CommandSpec{}, fmt.Errorf("invalid iRacing joinUri: %w", err)
		}
		spec.URI = uri
		spec.Name, spec.Args = uriOpenerCommand(uri, cfg.GOOS)
		return spec, nil
	}

	if cmd.JoinURI != nil && strings.TrimSpace(*cmd.JoinURI) != "" {
		uri, err := validateSafeURI(*cmd.JoinURI, "acmanager", "steam", "https", "http")
		if err != nil {
			return CommandSpec{}, fmt.Errorf("invalid joinUri: %w", err)
		}
		spec.URI = uri
		spec.Name, spec.Args = uriOpenerCommand(uri, cfg.GOOS)
		if cmd.Sim == protocol.SimAC {
			iniContent := GenerateACRaceINI(cmd, cfg.DefaultDriverName)
			spec.ConfigContent = iniContent
			if cfg.ACDocumentsDir != "" {
				iniPath, err := writeACRaceINI(cfg.ACDocumentsDir, iniContent)
				if err != nil {
					return CommandSpec{}, err
				}
				spec.ConfigFilePath = iniPath
			}
		}
		return spec, nil
	}

	if cmd.Sim == protocol.SimAC {
		iniContent := GenerateACRaceINI(cmd, cfg.DefaultDriverName)
		spec.ConfigContent = iniContent
		if cfg.ACDocumentsDir != "" {
			iniPath, err := writeACRaceINI(cfg.ACDocumentsDir, iniContent)
			if err != nil {
				return CommandSpec{}, err
			}
			spec.ConfigFilePath = iniPath
		}
		if cmd.ServerHost != nil && strings.TrimSpace(*cmd.ServerHost) != "" && (cfg.UseContentManager || cfg.ACExePath == "") {
			port := defaultACHTTPPort
			if cmd.ServerPort != nil {
				port = *cmd.ServerPort
			}
			uri, err := BuildContentManagerJoinURI(*cmd.ServerHost, port, "")
			if err != nil {
				return CommandSpec{}, err
			}
			spec.URI = uri
			spec.Name, spec.Args = uriOpenerCommand(uri, cfg.GOOS)
			return spec, nil
		}
		if cfg.ACExePath != "" {
			spec.Name = cfg.ACExePath
			spec.Notes = "direct acs.exe launch using race.ini"
			return spec, nil
		}
	}

	if exe := strings.TrimSpace(cfg.SimExecutables[cmd.Sim]); exe != "" {
		spec.Name = exe
		spec.Notes = "direct simulator executable launch"
		return spec, nil
	}

	appID, ok := SteamAppID(cmd.Sim)
	if !ok {
		return CommandSpec{}, fmt.Errorf("unsupported simulator %q", cmd.Sim)
	}
	spec.URI = "steam://rungameid/" + appID
	spec.Name, spec.Args = uriOpenerCommand(spec.URI, cfg.GOOS)
	return spec, nil
}

// Launcher manages the active simulator process, session clock, and pause/resume state.
// opMu serializes Launch/EndSession/EnforceClock operations and is always acquired before mu.
type Launcher struct {
	runner ProcessRunner
	cfg    Config

	opMu sync.Mutex

	mu             sync.Mutex
	generation     uint64
	active         bool
	isURI          bool
	sessionID      string
	sim            protocol.SimID
	status         protocol.RigStatus
	handle         ProcessHandle
	doneCh         chan struct{}
	clockStartedAt time.Time
	clockEndsAt    time.Time
	pausedAt       time.Time
	paused         bool
}

// New constructs a Launcher using runner (defaults to NewOSProcessRunner when nil).
func New(runner ProcessRunner, cfg Config) *Launcher {
	if runner == nil {
		runner = NewOSProcessRunner()
	}
	if cfg.StopTimeout <= 0 {
		cfg.StopTimeout = defaultStopTimeout
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Launcher{
		runner: runner,
		cfg:    cfg,
		status: protocol.RigStatusIdle,
	}
}

func parseClockTime(raw string) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339Nano, raw); err == nil {
		return t, nil
	}
	return time.Parse(time.RFC3339, raw)
}

func (l *Launcher) resetSessionLocked() {
	l.active = false
	l.isURI = false
	l.sessionID = ""
	l.status = protocol.RigStatusIdle
	l.clockStartedAt = time.Time{}
	l.clockEndsAt = time.Time{}
	l.pausedAt = time.Time{}
	l.paused = false
}

// Launch builds the command spec, stops any previous session process, and starts the new session.
func (l *Launcher) Launch(ctx context.Context, cmd protocol.RigLaunchCommand) (CommandSpec, error) {
	spec, err := BuildLaunchCommand(protocol.ServerToRigMessage{
		Type:   "rig.launch",
		Launch: &cmd,
	}, l.cfg)
	if err != nil {
		return CommandSpec{}, err
	}

	l.opMu.Lock()
	defer l.opMu.Unlock()

	l.stopCurrent(ctx)

	handle, err := l.runner.Start(ctx, spec.Name, spec.Args, spec.Env)
	if err != nil {
		return CommandSpec{}, err
	}

	isURI := spec.URI != ""
	doneCh := make(chan struct{})
	l.mu.Lock()
	l.generation++
	gen := l.generation
	l.active = true
	l.isURI = isURI
	l.sessionID = cmd.SessionID
	l.sim = cmd.Sim
	l.status = protocol.RigStatusWaitingStart
	l.handle = handle
	l.doneCh = doneCh
	l.clockStartedAt = time.Time{}
	l.clockEndsAt = time.Time{}
	l.pausedAt = time.Time{}
	l.paused = false
	l.mu.Unlock()

	go func() {
		waitErr := handle.Wait()
		close(doneCh)
		shouldLog := false
		l.mu.Lock()
		if l.generation == gen {
			l.handle = nil
			l.doneCh = nil
			isActiveStatus := l.status == protocol.RigStatusWaitingStart || l.status == protocol.RigStatusRunning || l.status == protocol.RigStatusPaused
			if isURI {
				if waitErr != nil && isActiveStatus {
					shouldLog = true
					l.resetSessionLocked()
				}
			} else if isActiveStatus {
				l.resetSessionLocked()
			}
		}
		l.mu.Unlock()
		if shouldLog {
			slog.Default().Warn("URI launcher exited non-zero", "sessionId", cmd.SessionID, "sim", cmd.Sim, "uri", spec.URI, "err", waitErr)
		}
	}()

	return spec, nil
}

// StartClock records the authoritative session clock window and transitions status to running.
func (l *Launcher) StartClock(cmd protocol.RigStartClockCommand) error {
	start, err := parseClockTime(cmd.ClockStartedAt)
	if err != nil {
		return fmt.Errorf("parse clockStartedAt: %w", err)
	}
	end, err := parseClockTime(cmd.ClockEndsAt)
	if err != nil {
		return fmt.Errorf("parse clockEndsAt: %w", err)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.active || l.sessionID != cmd.SessionID {
		return fmt.Errorf("session %q is not active", cmd.SessionID)
	}
	l.clockStartedAt = start
	l.clockEndsAt = end
	l.paused = false
	l.status = protocol.RigStatusRunning
	return nil
}

// ExtendTime updates the active session's clockEndsAt timestamp.
func (l *Launcher) ExtendTime(cmd protocol.RigExtendTimeCommand) error {
	end, err := parseClockTime(cmd.ClockEndsAt)
	if err != nil {
		return fmt.Errorf("parse clockEndsAt: %w", err)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.active || l.sessionID != cmd.SessionID {
		return fmt.Errorf("session %q is not active", cmd.SessionID)
	}
	l.clockEndsAt = end
	return nil
}

// Pause pauses the active session clock without marking it expired.
func (l *Launcher) Pause(cmd protocol.RigPauseCommand) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.active || l.sessionID != cmd.SessionID {
		return fmt.Errorf("session %q is not active", cmd.SessionID)
	}
	l.paused = true
	l.pausedAt = l.cfg.Now()
	l.status = protocol.RigStatusPaused
	return nil
}

// Resume resumes a paused session and optionally updates clockEndsAt.
func (l *Launcher) Resume(cmd protocol.RigResumeCommand) error {
	var newEnd time.Time
	var hasNewEnd bool
	if cmd.ClockEndsAt != "" {
		t, err := parseClockTime(cmd.ClockEndsAt)
		if err != nil {
			return fmt.Errorf("parse clockEndsAt: %w", err)
		}
		newEnd = t
		hasNewEnd = true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.active || l.sessionID != cmd.SessionID {
		return fmt.Errorf("session %q is not active", cmd.SessionID)
	}
	l.paused = false
	l.pausedAt = time.Time{}
	if hasNewEnd {
		l.clockEndsAt = newEnd
	}
	l.status = protocol.RigStatusRunning
	return nil
}

func (l *Launcher) checkExpiredLocked(now time.Time) (string, bool) {
	if !l.active || l.paused || l.status != protocol.RigStatusRunning || l.clockEndsAt.IsZero() {
		return "", false
	}
	if !now.Before(l.clockEndsAt) {
		return l.sessionID, true
	}
	return "", false
}

// CheckExpired reports whether the active running session has reached clockEndsAt.
func (l *Launcher) CheckExpired(now time.Time) (string, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.checkExpiredLocked(now)
}

// EnforceClock terminates the active session if its clockEndsAt has elapsed at now.
func (l *Launcher) EnforceClock(ctx context.Context, now time.Time) (string, bool, error) {
	l.opMu.Lock()
	defer l.opMu.Unlock()

	l.mu.Lock()
	sid, expired := l.checkExpiredLocked(now)
	if !expired {
		l.mu.Unlock()
		return "", false, nil
	}
	l.status = protocol.RigStatusEnding
	l.mu.Unlock()

	l.stopCurrent(ctx)
	return sid, true, nil
}

// EndSession gracefully terminates the active process and returns the rig to idle.
func (l *Launcher) EndSession(ctx context.Context, cmd protocol.RigEndSessionCommand) error {
	l.opMu.Lock()
	defer l.opMu.Unlock()

	l.mu.Lock()
	if !l.active {
		l.status = protocol.RigStatusIdle
		l.mu.Unlock()
		return nil
	}
	if cmd.SessionID != "" && l.sessionID != cmd.SessionID {
		activeID := l.sessionID
		l.mu.Unlock()
		return fmt.Errorf("session %q does not match active session %q", cmd.SessionID, activeID)
	}
	l.status = protocol.RigStatusEnding
	l.mu.Unlock()

	l.stopCurrent(ctx)
	return nil
}

func (l *Launcher) stopCurrent(ctx context.Context) {
	l.mu.Lock()
	handle := l.handle
	doneCh := l.doneCh
	gen := l.generation
	l.handle = nil
	l.doneCh = nil
	l.mu.Unlock()

	if handle != nil && doneCh != nil {
		if err := handle.Terminate(); err != nil {
			_ = handle.Kill()
		}
		timeout := l.cfg.StopTimeout
		if timeout <= 0 {
			timeout = defaultStopTimeout
		}
		timer := time.NewTimer(timeout)
		select {
		case <-doneCh:
			timer.Stop()
		case <-timer.C:
			_ = handle.Kill()
			waitKill := time.NewTimer(time.Second)
			select {
			case <-doneCh:
			case <-waitKill.C:
			case <-ctx.Done():
			}
			waitKill.Stop()
		case <-ctx.Done():
			timer.Stop()
			_ = handle.Kill()
		}
	}

	l.mu.Lock()
	if l.generation == gen {
		l.resetSessionLocked()
	}
	l.mu.Unlock()
}

// State returns a snapshot of the launcher's current session state.
func (l *Launcher) State() SessionSnapshot {
	l.mu.Lock()
	defer l.mu.Unlock()
	return SessionSnapshot{
		Active:         l.active,
		SessionID:      l.sessionID,
		Sim:            l.sim,
		Status:         l.status,
		ClockStartedAt: l.clockStartedAt,
		ClockEndsAt:    l.clockEndsAt,
		Paused:         l.paused,
	}
}
