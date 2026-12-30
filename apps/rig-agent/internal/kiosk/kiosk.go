// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package kiosk

import (
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
)

const defaultKioskWindowTitle = "OpenPit Kiosk"

// WindowSupervisor manages kiosk browser visibility and focus around simulator launches.
type WindowSupervisor interface {
	HideForSim() error
	RestoreForeground() error
	OpenKioskBrowser(url string) error
}

// Config configures the platform WindowSupervisor.
type Config struct {
	WindowTitle string
	BrowserExe  string
	Logger      *slog.Logger
}

// NewSupervisor creates a platform-specific zero-CGO WindowSupervisor.
func NewSupervisor(cfg Config) WindowSupervisor {
	if strings.TrimSpace(cfg.WindowTitle) == "" {
		cfg.WindowTitle = defaultKioskWindowTitle
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	return newPlatformSupervisor(cfg)
}

// ValidateKioskURL ensures kiosk browser URLs use http or https without control characters.
func ValidateKioskURL(raw string) error {
	clean := strings.TrimSpace(raw)
	if clean == "" {
		return errors.New("kiosk URL must not be empty")
	}
	for _, r := range clean {
		if r < 0x20 || r == 0x7f {
			return errors.New("kiosk URL contains invalid control characters")
		}
	}
	parsed, err := url.Parse(clean)
	if err != nil {
		return fmt.Errorf("parse kiosk URL: %w", err)
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return fmt.Errorf("kiosk URL scheme %q is not allowed (expected http or https)", parsed.Scheme)
	}
	if parsed.Host == "" {
		return errors.New("kiosk URL must include a host")
	}
	return nil
}
