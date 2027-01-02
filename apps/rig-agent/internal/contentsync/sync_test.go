// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package contentsync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func TestScanDirAndSyncEndToEnd(t *testing.T) {
	t.Parallel()

	// Prepare local rig directory with one unchanged file and one obsolete file.
	rigDir := t.TempDir()
	unchangedData := []byte("monza-v2-unchanged")
	obsoleteData := []byte("old-mod-to-delete")
	if err := os.MkdirAll(filepath.Join(rigDir, "track", "monza"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(rigDir, "car", "old_car"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rigDir, "track", "monza", "models.ini"), unchangedData, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rigDir, "car", "old_car", "data.acd"), obsoleteData, 0o644); err != nil {
		t.Fatal(err)
	}
	// Hidden files and temp files must be ignored by ScanDir.
	if err := os.WriteFile(filepath.Join(rigDir, "car", ".DS_Store"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	scanned, err := ScanDir(rigDir)
	if err != nil {
		t.Fatalf("ScanDir: %v", err)
	}
	if len(scanned) != 2 {
		t.Fatalf("expected 2 scanned entries, got %d: %+v", len(scanned), scanned)
	}

	// Server has a new multi-chunk car file and an empty file, plus keeps monza, removes old_car.
	newCarData := []byte("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")
	newCarHash := sha256Hex(newCarData)
	emptyHash := sha256Hex(nil)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Rig-Token") != "rig-secret" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/content/plan":
			var req planRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			chunkSize := int64(20)
			if req.ChunkSizeBytes > 0 {
				chunkSize = req.ChunkSizeBytes
			}
			var chunks []DeltaChunk
			total := int((int64(len(newCarData)) + chunkSize - 1) / chunkSize)
			for i := 0; i < total; i++ {
				off := int64(i) * chunkSize
				length := chunkSize
				if off+length > int64(len(newCarData)) {
					length = int64(len(newCarData)) - off
				}
				chunks = append(chunks, DeltaChunk{
					ChunkID:     "c-" + strconv.Itoa(i),
					Category:    "car",
					Path:        "gt3_ferrari/data.acd",
					Index:       i,
					TotalChunks: total,
					Offset:      off,
					Length:      length,
					FileSHA256:  newCarHash,
				})
			}
			chunks = append(chunks, DeltaChunk{
				ChunkID:     "empty-0",
				Category:    "csp",
				Path:        "marker.txt",
				Index:       0,
				TotalChunks: 1,
				Offset:      0,
				Length:      0,
				FileSHA256:  emptyHash,
			})
			resp := planResponse{
				ManifestHash: "abc123",
			}
			resp.Diff.Unchanged = []AssetEntry{{
				Category:  "track",
				Path:      "monza/models.ini",
				SizeBytes: int64(len(unchangedData)),
				SHA256:    sha256Hex(unchangedData),
			}}
			resp.Plan.ChunkSizeBytes = chunkSize
			resp.Plan.TotalTransferBytes = int64(len(newCarData))
			resp.Plan.Chunks = chunks
			resp.Plan.DeleteTargets = []DeleteTarget{{Category: "car", Path: "old_car/data.acd"}}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(resp)
		case "/api/v1/content/chunk":
			cat := r.URL.Query().Get("category")
			rel := r.URL.Query().Get("path")
			off, _ := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
			length, _ := strconv.ParseInt(r.URL.Query().Get("length"), 10, 64)
			var src []byte
			if cat == "car" && rel == "gt3_ferrari/data.acd" {
				src = newCarData
			} else if cat == "csp" && rel == "marker.txt" {
				src = []byte{}
			} else {
				http.NotFound(w, r)
				return
			}
			slice := src[off : off+length]
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("X-OpenPit-Chunk-Sha256", sha256Hex(slice))
			w.Header().Set("X-OpenPit-Total-Size", strconv.Itoa(len(src)))
			_, _ = w.Write(slice)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	report, err := Sync(context.Background(), Config{
		ServerURL:      srv.URL,
		RigToken:       "rig-secret",
		TargetDir:      rigDir,
		ChunkSizeBytes: 20,
		DeleteRemoved:  true,
	})
	if err != nil {
		t.Fatalf("Sync failed: %v", err)
	}
	if report.FilesUpdated != 2 {
		t.Fatalf("expected 2 updated files, got %d", report.FilesUpdated)
	}
	if report.FilesDeleted != 1 {
		t.Fatalf("expected 1 deleted file, got %d", report.FilesDeleted)
	}
	if report.SkippedUnchanged != 1 {
		t.Fatalf("expected 1 unchanged file, got %d", report.SkippedUnchanged)
	}
	if report.BytesDownloaded != int64(len(newCarData)) {
		t.Fatalf("expected %d bytes downloaded, got %d", len(newCarData), report.BytesDownloaded)
	}

	gotCar, err := os.ReadFile(filepath.Join(rigDir, "car", "gt3_ferrari", "data.acd"))
	if err != nil {
		t.Fatalf("read synced car: %v", err)
	}
	if string(gotCar) != string(newCarData) {
		t.Fatalf("car content mismatch: got %q", string(gotCar))
	}
	if _, err := os.Stat(filepath.Join(rigDir, "csp", "marker.txt")); err != nil {
		t.Fatalf("expected empty marker file: %v", err)
	}
	if _, err := os.Stat(filepath.Join(rigDir, "car", "old_car", "data.acd")); !os.IsNotExist(err) {
		t.Fatalf("expected obsolete file to be deleted, err=%v", err)
	}
}

func TestSyncRejectsTraversalAndCorruptedChunks(t *testing.T) {
	t.Parallel()

	rigDir := t.TempDir()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/content/plan" {
			var resp planResponse
			resp.ManifestHash = "bad"
			resp.Plan.Chunks = []DeltaChunk{{
				ChunkID:     "evil",
				Category:    "car",
				Path:        "../../pwned.txt",
				Index:       0,
				TotalChunks: 1,
				Offset:      0,
				Length:      4,
				FileSHA256:  sha256Hex([]byte("evil")),
			}}
			_ = json.NewEncoder(w).Encode(resp)
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	_, err := Sync(context.Background(), Config{
		ServerURL: srv.URL,
		TargetDir: rigDir,
	})
	if err == nil || !strings.Contains(err.Error(), "invalid") {
		t.Fatalf("expected path traversal rejection, got %v", err)
	}

	// Now test corrupted chunk digest rejection.
	srv2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/content/plan":
			var resp planResponse
			resp.ManifestHash = "corrupt"
			resp.Plan.Chunks = []DeltaChunk{{
				ChunkID:     "c0",
				Category:    "car",
				Path:        "good/data.acd",
				Index:       0,
				TotalChunks: 1,
				Offset:      0,
				Length:      5,
				FileSHA256:  sha256Hex([]byte("hello")),
			}}
			_ = json.NewEncoder(w).Encode(resp)
		case "/api/v1/content/chunk":
			w.Header().Set("X-OpenPit-Chunk-Sha256", sha256Hex([]byte("hello")))
			_, _ = w.Write([]byte("HELLO")) // corrupted bytes
		}
	}))
	defer srv2.Close()

	_, err = Sync(context.Background(), Config{
		ServerURL: srv2.URL,
		TargetDir: rigDir,
	})
	if err == nil || !strings.Contains(err.Error(), "sha256") {
		t.Fatalf("expected sha256 mismatch error, got %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(rigDir, "car", "good", "data.acd")); !os.IsNotExist(statErr) {
		t.Fatalf("corrupted file should not have been committed")
	}
}
