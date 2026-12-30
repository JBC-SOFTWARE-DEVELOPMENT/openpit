// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package rigcheck

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

const (
	defaultMinDiskFreeBytes  = 5 * 1024 * 1024 * 1024  // 5 GiB
	defaultWarnDiskFreeBytes = 20 * 1024 * 1024 * 1024 // 20 GiB
	defaultWarnRTT           = 150 * time.Millisecond
	defaultFailRTT           = 1000 * time.Millisecond
	defaultHTTPTimeout       = 3 * time.Second
)

// Config configures rig pre-flight health checks.
type Config struct {
	RigID             string
	ServerURL         string
	DiskPath          string
	SimPaths          map[protocol.SimID]string
	MinDiskFreeBytes  uint64
	WarnDiskFreeBytes uint64
	WarnRTT           time.Duration
	FailRTT           time.Duration
	HTTPClient        *http.Client
	DiskFreeFn        func(path string) (uint64, error)
	Now               func() time.Time
}

// Checker validates disk space, sim install paths, and venue-server RTT.
type Checker struct {
	cfg Config
}

// New constructs a rig health Checker with safe defaults.
func New(cfg Config) *Checker {
	if cfg.DiskPath == "" {
		cfg.DiskPath = "."
	}
	if cfg.MinDiskFreeBytes == 0 {
		cfg.MinDiskFreeBytes = defaultMinDiskFreeBytes
	}
	if cfg.WarnDiskFreeBytes == 0 {
		cfg.WarnDiskFreeBytes = defaultWarnDiskFreeBytes
	}
	if cfg.WarnRTT <= 0 {
		cfg.WarnRTT = defaultWarnRTT
	}
	if cfg.FailRTT <= 0 {
		cfg.FailRTT = defaultFailRTT
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Timeout: defaultHTTPTimeout}
	}
	if cfg.DiskFreeFn == nil {
		cfg.DiskFreeFn = diskFreeBytes
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Checker{cfg: cfg}
}

// Check runs all pre-flight checks and aggregates the overall RigCheckResult.
func (c *Checker) Check(ctx context.Context) protocol.RigCheckResult {
	items := []protocol.RigCheckItem{
		c.checkDiskSpace(),
		c.checkSimPaths(),
		c.checkServerRTT(ctx),
	}

	status := protocol.RigCheckReady
	for _, item := range items {
		if item.Status == "fail" {
			status = protocol.RigCheckNotReady
			break
		}
		if item.Status == "warn" {
			status = protocol.RigCheckReadyWithWarnings
		}
	}

	return protocol.RigCheckResult{
		RigID:     c.cfg.RigID,
		Status:    status,
		CheckedAt: c.cfg.Now().UTC().Format(time.RFC3339),
		Items:     items,
	}
}

func formatGiB(bytes uint64) string {
	return fmt.Sprintf("%.1f GiB", float64(bytes)/(1024*1024*1024))
}

func (c *Checker) checkDiskSpace() protocol.RigCheckItem {
	freeBytes, err := c.cfg.DiskFreeFn(c.cfg.DiskPath)
	if err != nil {
		return protocol.RigCheckItem{
			Name:    "disk_space",
			Status:  "fail",
			Message: fmt.Sprintf("unable to check disk space at %s: %v", c.cfg.DiskPath, err),
		}
	}
	if freeBytes < c.cfg.MinDiskFreeBytes {
		return protocol.RigCheckItem{
			Name:    "disk_space",
			Status:  "fail",
			Message: fmt.Sprintf("%s free on %s (minimum %s required)", formatGiB(freeBytes), c.cfg.DiskPath, formatGiB(c.cfg.MinDiskFreeBytes)),
		}
	}
	if freeBytes < c.cfg.WarnDiskFreeBytes {
		return protocol.RigCheckItem{
			Name:    "disk_space",
			Status:  "warn",
			Message: fmt.Sprintf("%s free on %s (recommended %s+)", formatGiB(freeBytes), c.cfg.DiskPath, formatGiB(c.cfg.WarnDiskFreeBytes)),
		}
	}
	return protocol.RigCheckItem{
		Name:    "disk_space",
		Status:  "ok",
		Message: fmt.Sprintf("%s free on %s", formatGiB(freeBytes), c.cfg.DiskPath),
	}
}

func (c *Checker) checkSimPaths() protocol.RigCheckItem {
	if len(c.cfg.SimPaths) == 0 {
		return protocol.RigCheckItem{
			Name:    "sim_install",
			Status:  "warn",
			Message: "no simulator install paths configured",
		}
	}
	var missing []string
	present := 0
	for sim, p := range c.cfg.SimPaths {
		trimmed := strings.TrimSpace(p)
		if trimmed == "" {
			continue
		}
		if _, err := os.Stat(trimmed); err != nil {
			missing = append(missing, fmt.Sprintf("%s (%s)", sim, trimmed))
			continue
		}
		present++
	}
	if present == 0 && len(missing) == 0 {
		return protocol.RigCheckItem{
			Name:    "sim_install",
			Status:  "warn",
			Message: "no simulator install paths configured",
		}
	}
	if len(missing) > 0 {
		return protocol.RigCheckItem{
			Name:    "sim_install",
			Status:  "fail",
			Message: fmt.Sprintf("missing simulator path(s): %s", strings.Join(missing, ", ")),
		}
	}
	return protocol.RigCheckItem{
		Name:    "sim_install",
		Status:  "ok",
		Message: fmt.Sprintf("verified %d simulator install path(s)", present),
	}
}

func (c *Checker) checkServerRTT(ctx context.Context) protocol.RigCheckItem {
	base := strings.TrimRight(strings.TrimSpace(c.cfg.ServerURL), "/")
	if base == "" {
		return protocol.RigCheckItem{
			Name:    "server_rtt",
			Status:  "fail",
			Message: "venue server URL is not configured",
		}
	}
	healthURL := base + "/api/v1/health"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, healthURL, nil)
	if err != nil {
		return protocol.RigCheckItem{
			Name:    "server_rtt",
			Status:  "fail",
			Message: fmt.Sprintf("invalid health URL %s: %v", healthURL, err),
		}
	}

	start := c.cfg.Now()
	resp, err := c.cfg.HTTPClient.Do(req)
	rtt := c.cfg.Now().Sub(start)
	if err != nil {
		return protocol.RigCheckItem{
			Name:    "server_rtt",
			Status:  "fail",
			Message: fmt.Sprintf("health probe failed for %s: %v", healthURL, err),
		}
	}
	defer func() {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
	}()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return protocol.RigCheckItem{
			Name:    "server_rtt",
			Status:  "fail",
			Message: fmt.Sprintf("venue server returned HTTP %d from %s", resp.StatusCode, healthURL),
		}
	}
	if rtt > c.cfg.FailRTT {
		return protocol.RigCheckItem{
			Name:    "server_rtt",
			Status:  "fail",
			Message: fmt.Sprintf("venue server RTT %s exceeds %s limit", rtt.Round(time.Millisecond), c.cfg.FailRTT),
		}
	}
	if rtt > c.cfg.WarnRTT {
		return protocol.RigCheckItem{
			Name:    "server_rtt",
			Status:  "warn",
			Message: fmt.Sprintf("venue server RTT %s exceeds %s warning threshold", rtt.Round(time.Millisecond), c.cfg.WarnRTT),
		}
	}
	return protocol.RigCheckItem{
		Name:    "server_rtt",
		Status:  "ok",
		Message: fmt.Sprintf("venue server healthy (RTT %s)", rtt.Round(time.Millisecond)),
	}
}
