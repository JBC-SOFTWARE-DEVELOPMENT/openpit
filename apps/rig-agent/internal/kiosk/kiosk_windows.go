// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
//go:build windows

package kiosk

import (
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"syscall"
	"unsafe"
)

const (
	swHide    = 0
	swRestore = 9
)

var (
	user32                  = syscall.NewLazyDLL("user32.dll")
	procFindWindowW         = user32.NewProc("FindWindowW")
	procShowWindow          = user32.NewProc("ShowWindow")
	procSetForegroundWindow = user32.NewProc("SetForegroundWindow")
)

type windowsSupervisor struct {
	cfg Config
}

func newPlatformSupervisor(cfg Config) WindowSupervisor {
	return &windowsSupervisor{cfg: cfg}
}

func (s *windowsSupervisor) findWindow() (uintptr, error) {
	titlePtr, err := syscall.UTF16PtrFromString(s.cfg.WindowTitle)
	if err != nil {
		return 0, fmt.Errorf("encode window title: %w", err)
	}
	hwnd, _, _ := procFindWindowW.Call(0, uintptr(unsafe.Pointer(titlePtr)))
	if hwnd == 0 {
		return 0, fmt.Errorf("kiosk window %q not found", s.cfg.WindowTitle)
	}
	return hwnd, nil
}

func (s *windowsSupervisor) HideForSim() error {
	hwnd, err := s.findWindow()
	if err != nil {
		return err
	}
	_, _, _ = procShowWindow.Call(hwnd, swHide)
	return nil
}

func (s *windowsSupervisor) RestoreForeground() error {
	hwnd, err := s.findWindow()
	if err != nil {
		return err
	}
	_, _, _ = procShowWindow.Call(hwnd, swRestore)
	ret, _, callErr := procSetForegroundWindow.Call(hwnd)
	if ret == 0 {
		return fmt.Errorf("set foreground window %q: %w", s.cfg.WindowTitle, callErr)
	}
	return nil
}

func (s *windowsSupervisor) OpenKioskBrowser(rawURL string) error {
	if err := ValidateKioskURL(rawURL); err != nil {
		return err
	}
	trimmed := strings.TrimSpace(rawURL)
	exe := s.cfg.BrowserExe
	if exe == "" {
		exe = "msedge.exe"
	}
	cmd := exec.Command(exe, "--kiosk", "--no-first-run", "--disable-session-crashed-bubble", trimmed)
	err := cmd.Start()
	if err == nil {
		return nil
	}
	if errors.Is(err, exec.ErrNotFound) {
		return exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", trimmed).Start()
	}
	return fmt.Errorf("open kiosk browser %q: %w", exe, err)
}
