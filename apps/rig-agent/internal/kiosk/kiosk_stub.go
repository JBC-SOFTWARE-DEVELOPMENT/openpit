// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
//go:build !windows

package kiosk

type stubSupervisor struct {
	cfg Config
}

func newPlatformSupervisor(cfg Config) WindowSupervisor {
	return &stubSupervisor{cfg: cfg}
}

func (s *stubSupervisor) HideForSim() error {
	s.cfg.Logger.Info("kiosk HideForSim (stub)", "windowTitle", s.cfg.WindowTitle)
	return nil
}

func (s *stubSupervisor) RestoreForeground() error {
	s.cfg.Logger.Info("kiosk RestoreForeground (stub)", "windowTitle", s.cfg.WindowTitle)
	return nil
}

func (s *stubSupervisor) OpenKioskBrowser(rawURL string) error {
	if err := ValidateKioskURL(rawURL); err != nil {
		return err
	}
	s.cfg.Logger.Info("kiosk OpenKioskBrowser (stub)", "url", rawURL)
	return nil
}
