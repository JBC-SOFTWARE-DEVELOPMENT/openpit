// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package rigcheck

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

func TestCheckerReady(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/health" {
			t.Errorf("unexpected path %q", r.URL.Path)
			http.NotFound(w, r)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	simPath := t.TempDir()
	checker := New(Config{
		RigID:             "rig-1",
		ServerURL:         srv.URL,
		DiskPath:          simPath,
		SimPaths:          map[protocol.SimID]string{protocol.SimAC: simPath},
		MinDiskFreeBytes:  5 * 1024 * 1024 * 1024,
		WarnDiskFreeBytes: 20 * 1024 * 1024 * 1024,
		WarnRTT:           500 * time.Millisecond,
		FailRTT:           2 * time.Second,
		DiskFreeFn: func(string) (uint64, error) {
			return 50 * 1024 * 1024 * 1024, nil
		},
	})

	res := checker.Check(context.Background())
	if res.RigID != "rig-1" {
		t.Fatalf("RigID = %q, want rig-1", res.RigID)
	}
	if res.Status != protocol.RigCheckReady {
		t.Fatalf("Status = %q, want ready (items=%+v)", res.Status, res.Items)
	}
	if len(res.Items) != 3 {
		t.Fatalf("len(Items) = %d, want 3", len(res.Items))
	}
	if _, err := time.Parse(time.RFC3339, res.CheckedAt); err != nil {
		t.Fatalf("CheckedAt not RFC3339: %q (%v)", res.CheckedAt, err)
	}
}

func TestCheckerWarningsThresholds(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(25 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	simPath := t.TempDir()
	checker := New(Config{
		RigID:             "rig-warn",
		ServerURL:         srv.URL,
		DiskPath:          simPath,
		SimPaths:          map[protocol.SimID]string{protocol.SimAC: simPath},
		MinDiskFreeBytes:  5 * 1024 * 1024 * 1024,
		WarnDiskFreeBytes: 20 * 1024 * 1024 * 1024,
		WarnRTT:           10 * time.Millisecond,
		FailRTT:           2 * time.Second,
		DiskFreeFn: func(string) (uint64, error) {
			return 10 * 1024 * 1024 * 1024, nil
		},
	})

	res := checker.Check(context.Background())
	if res.Status != protocol.RigCheckReadyWithWarnings {
		t.Fatalf("Status = %q, want ready_with_warnings (items=%+v)", res.Status, res.Items)
	}
	for _, item := range res.Items {
		if item.Name == "disk_space" && item.Status != "warn" {
			t.Fatalf("disk_space status = %q, want warn", item.Status)
		}
		if item.Name == "server_rtt" && item.Status != "warn" {
			t.Fatalf("server_rtt status = %q, want warn", item.Status)
		}
	}
}

func TestCheckerNotReadyThresholds(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer srv.Close()

	missing := filepath.Join(t.TempDir(), "does-not-exist")
	checker := New(Config{
		RigID:             "rig-fail",
		ServerURL:         srv.URL,
		DiskPath:          t.TempDir(),
		SimPaths:          map[protocol.SimID]string{protocol.SimAC: missing},
		MinDiskFreeBytes:  5 * 1024 * 1024 * 1024,
		WarnDiskFreeBytes: 20 * 1024 * 1024 * 1024,
		DiskFreeFn: func(string) (uint64, error) {
			return 1 * 1024 * 1024 * 1024, nil
		},
	})

	res := checker.Check(context.Background())
	if res.Status != protocol.RigCheckNotReady {
		t.Fatalf("Status = %q, want not_ready (items=%+v)", res.Status, res.Items)
	}
	for _, item := range res.Items {
		if item.Status != "fail" {
			t.Fatalf("expected item %s to fail, got %q (%s)", item.Name, item.Status, item.Message)
		}
	}
}

func TestPlatformDiskFreeBytesWorks(t *testing.T) {
	free, err := diskFreeBytes(t.TempDir())
	if err != nil {
		t.Fatalf("diskFreeBytes failed: %v", err)
	}
	if free == 0 {
		t.Fatal("expected non-zero free bytes on temp dir")
	}
}
