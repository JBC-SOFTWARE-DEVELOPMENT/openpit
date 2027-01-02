// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package contentsync

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	DefaultChunkSizeBytes int64 = 1024 * 1024
	MaxChunkSizeBytes     int64 = 8 * 1024 * 1024
)

var validCategories = map[string]bool{
	"car":   true,
	"track": true,
	"csp":   true,
	"app":   true,
}

// AssetEntry represents one local or remote content file in the manifest.
type AssetEntry struct {
	Category  string `json:"category"`
	Path      string `json:"path"`
	SizeBytes int64  `json:"sizeBytes"`
	SHA256    string `json:"sha256"`
}

// DeltaChunk mirrors the chunk metadata returned by POST /api/v1/content/plan.
type DeltaChunk struct {
	ChunkID     string `json:"chunkId"`
	Category    string `json:"category"`
	Path        string `json:"path"`
	Index       int    `json:"index"`
	TotalChunks int    `json:"totalChunks"`
	Offset      int64  `json:"offset"`
	Length      int64  `json:"length"`
	FileSHA256  string `json:"fileSha256"`
}

// DeleteTarget mirrors the file deletion target returned by POST /api/v1/content/plan.
type DeleteTarget struct {
	Category string `json:"category"`
	Path     string `json:"path"`
}

// Config configures a LAN content sync run from the venue server into TargetDir.
type Config struct {
	ServerURL      string
	RigToken       string
	TargetDir      string
	ChunkSizeBytes int64
	DeleteRemoved  bool
	HTTPClient     *http.Client
}

// SyncReport summarizes what changed during a LAN content sync run.
type SyncReport struct {
	ManifestHash     string `json:"manifestHash"`
	FilesUpdated     int    `json:"filesUpdated"`
	FilesDeleted     int    `json:"filesDeleted"`
	SkippedUnchanged int    `json:"skippedUnchanged"`
	ChunksDownloaded int    `json:"chunksDownloaded"`
	BytesDownloaded  int64  `json:"bytesDownloaded"`
}

type planRequest struct {
	Entries        []AssetEntry `json:"entries"`
	ChunkSizeBytes int64        `json:"chunkSizeBytes,omitempty"`
}

type planResponse struct {
	ManifestHash string `json:"manifestHash"`
	Diff         struct {
		Unchanged []AssetEntry `json:"unchanged"`
	} `json:"diff"`
	Plan struct {
		ChunkSizeBytes     int64          `json:"chunkSizeBytes"`
		TotalTransferBytes int64          `json:"totalTransferBytes"`
		Chunks             []DeltaChunk   `json:"chunks"`
		DeleteTargets      []DeleteTarget `json:"deleteTargets"`
	} `json:"plan"`
}

func isIgnoredName(name string) bool {
	return strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".openpit.tmp")
}

func validateSafePath(category, relPath string) ([]string, error) {
	if !validCategories[category] {
		return nil, fmt.Errorf("invalid content category: %q", category)
	}
	norm := strings.ReplaceAll(strings.TrimSpace(relPath), "\\", "/")
	if norm == "" || strings.HasPrefix(norm, "/") || strings.ContainsRune(norm, '\x00') || strings.ContainsRune(norm, ':') {
		return nil, fmt.Errorf("invalid content path: %q", relPath)
	}
	segs := strings.Split(norm, "/")
	for _, seg := range segs {
		if seg == "" || seg == "." || seg == ".." || isIgnoredName(seg) {
			return nil, fmt.Errorf("invalid content path segment in %q", relPath)
		}
	}
	return segs, nil
}

func resolveSafeTarget(rootDir, category, relPath string) (string, error) {
	segs, err := validateSafePath(category, relPath)
	if err != nil {
		return "", err
	}
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return "", err
	}
	catRoot := filepath.Join(absRoot, category)
	target := filepath.Join(append([]string{catRoot}, segs...)...)
	rel, err := filepath.Rel(catRoot, target)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		return "", fmt.Errorf("invalid content path escapes target root: %q", relPath)
	}
	return target, nil
}

func hashFile(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer func() { _ = f.Close() }()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

// ScanDir walks <rootDir>/{car,track,csp,app}, skipping symlinks, dotfiles, and temp files.
func ScanDir(rootDir string) ([]AssetEntry, error) {
	entries := make([]AssetEntry, 0)
	categories := []string{"app", "car", "csp", "track"}
	for _, category := range categories {
		catDir := filepath.Join(rootDir, category)
		info, err := os.Lstat(catDir)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return nil, err
		}
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			continue
		}

		err = filepath.WalkDir(catDir, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			if p == catDir {
				return nil
			}
			if isIgnoredName(d.Name()) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if d.Type()&os.ModeSymlink != 0 {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if d.IsDir() {
				return nil
			}
			if !d.Type().IsRegular() {
				return nil
			}
			rel, err := filepath.Rel(catDir, p)
			if err != nil {
				return err
			}
			digest, size, err := hashFile(p)
			if err != nil {
				return err
			}
			entries = append(entries, AssetEntry{
				Category:  category,
				Path:      filepath.ToSlash(rel),
				SizeBytes: size,
				SHA256:    digest,
			})
			return nil
		})
		if err != nil {
			return nil, err
		}
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Category != entries[j].Category {
			return entries[i].Category < entries[j].Category
		}
		return entries[i].Path < entries[j].Path
	})
	return entries, nil
}

// Sync synchronizes LAN sim content from the venue server into cfg.TargetDir.
func Sync(ctx context.Context, cfg Config) (*SyncReport, error) {
	if strings.TrimSpace(cfg.ServerURL) == "" {
		return nil, errors.New("server URL is required")
	}
	if strings.TrimSpace(cfg.TargetDir) == "" {
		return nil, errors.New("target directory is required")
	}
	if err := os.MkdirAll(cfg.TargetDir, 0o755); err != nil {
		return nil, fmt.Errorf("create target dir: %w", err)
	}

	chunkSize := cfg.ChunkSizeBytes
	if chunkSize <= 0 {
		chunkSize = DefaultChunkSizeBytes
	}
	if chunkSize > MaxChunkSizeBytes {
		chunkSize = MaxChunkSizeBytes
	}

	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 60 * time.Second}
	}

	localEntries, err := ScanDir(cfg.TargetDir)
	if err != nil {
		return nil, fmt.Errorf("scan local content: %w", err)
	}

	baseURL := strings.TrimRight(cfg.ServerURL, "/")
	planBody, err := json.Marshal(planRequest{
		Entries:        localEntries,
		ChunkSizeBytes: chunkSize,
	})
	if err != nil {
		return nil, err
	}

	planReq, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/api/v1/content/plan", bytes.NewReader(planBody))
	if err != nil {
		return nil, err
	}
	planReq.Header.Set("Content-Type", "application/json")
	if cfg.RigToken != "" {
		planReq.Header.Set("X-Rig-Token", cfg.RigToken)
	}

	planResp, err := client.Do(planReq)
	if err != nil {
		return nil, fmt.Errorf("request content plan: %w", err)
	}
	defer func() { _ = planResp.Body.Close() }()
	if planResp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(planResp.Body, 1024))
		return nil, fmt.Errorf("content plan failed (%d): %s", planResp.StatusCode, strings.TrimSpace(string(body)))
	}

	var plan planResponse
	if err := json.NewDecoder(planResp.Body).Decode(&plan); err != nil {
		return nil, fmt.Errorf("decode content plan: %w", err)
	}

	report := &SyncReport{
		ManifestHash:     plan.ManifestHash,
		SkippedUnchanged: len(plan.Diff.Unchanged),
	}

	// Group chunks by (category, path) in deterministic order.
	type fileKey struct {
		category string
		path     string
	}
	grouped := make(map[fileKey][]DeltaChunk)
	var keys []fileKey
	for _, ch := range plan.Plan.Chunks {
		if _, err := resolveSafeTarget(cfg.TargetDir, ch.Category, ch.Path); err != nil {
			return nil, err
		}
		k := fileKey{category: ch.Category, path: ch.Path}
		if _, exists := grouped[k]; !exists {
			keys = append(keys, k)
		}
		grouped[k] = append(grouped[k], ch)
	}

	for _, k := range keys {
		chunks := grouped[k]
		sort.Slice(chunks, func(i, j int) bool { return chunks[i].Index < chunks[j].Index })

		targetPath, err := resolveSafeTarget(cfg.TargetDir, k.category, k.path)
		if err != nil {
			return nil, err
		}
		if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
			return nil, fmt.Errorf("mkdir %s: %w", filepath.Dir(targetPath), err)
		}

		tmpPath := targetPath + ".openpit.tmp"
		tmpFile, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			return nil, fmt.Errorf("create temp file: %w", err)
		}

		fileHasher := sha256.New()
		expectedFileHash := strings.ToLower(strings.TrimSpace(chunks[0].FileSHA256))
		writeErr := func() error {
			for idx, ch := range chunks {
				if ch.Index != idx {
					return fmt.Errorf("missing chunk index %d for %s/%s", idx, k.category, k.path)
				}
				q := url.Values{}
				q.Set("category", ch.Category)
				q.Set("path", ch.Path)
				q.Set("offset", strconv.FormatInt(ch.Offset, 10))
				q.Set("length", strconv.FormatInt(ch.Length, 10))

				chunkReq, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/api/v1/content/chunk?"+q.Encode(), nil)
				if err != nil {
					return err
				}
				if cfg.RigToken != "" {
					chunkReq.Header.Set("X-Rig-Token", cfg.RigToken)
				}
				chunkResp, err := client.Do(chunkReq)
				if err != nil {
					return fmt.Errorf("fetch chunk %s: %w", ch.ChunkID, err)
				}
				data, readErr := io.ReadAll(io.LimitReader(chunkResp.Body, MaxChunkSizeBytes+1))
				_ = chunkResp.Body.Close()
				if readErr != nil {
					return fmt.Errorf("read chunk %s: %w", ch.ChunkID, readErr)
				}
				if chunkResp.StatusCode != http.StatusOK {
					return fmt.Errorf("chunk %s returned status %d", ch.ChunkID, chunkResp.StatusCode)
				}
				if int64(len(data)) != ch.Length {
					return fmt.Errorf("chunk %s length mismatch: expected %d, got %d", ch.ChunkID, ch.Length, len(data))
				}

				chunkSum := sha256.Sum256(data)
				chunkHex := hex.EncodeToString(chunkSum[:])
				if hdr := strings.ToLower(strings.TrimSpace(chunkResp.Header.Get("X-OpenPit-Chunk-Sha256"))); hdr != "" && hdr != chunkHex {
					return fmt.Errorf("chunk %s sha256 mismatch: header=%s actual=%s", ch.ChunkID, hdr, chunkHex)
				}

				if len(data) > 0 {
					if _, err := tmpFile.Write(data); err != nil {
						return err
					}
					_, _ = fileHasher.Write(data)
				}
				report.ChunksDownloaded++
				report.BytesDownloaded += int64(len(data))
			}
			return nil
		}()

		closeErr := tmpFile.Close()
		if writeErr != nil {
			_ = os.Remove(tmpPath)
			return nil, writeErr
		}
		if closeErr != nil {
			_ = os.Remove(tmpPath)
			return nil, closeErr
		}

		actualFileHash := hex.EncodeToString(fileHasher.Sum(nil))
		if actualFileHash != expectedFileHash {
			_ = os.Remove(tmpPath)
			return nil, fmt.Errorf("file %s/%s sha256 mismatch: expected %s, got %s", k.category, k.path, expectedFileHash, actualFileHash)
		}

		if err := os.Rename(tmpPath, targetPath); err != nil {
			_ = os.Remove(tmpPath)
			return nil, fmt.Errorf("commit synced file %s: %w", targetPath, err)
		}
		report.FilesUpdated++
	}

	if cfg.DeleteRemoved {
		for _, target := range plan.Plan.DeleteTargets {
			delPath, err := resolveSafeTarget(cfg.TargetDir, target.Category, target.Path)
			if err != nil {
				return nil, err
			}
			if err := os.Remove(delPath); err != nil && !errors.Is(err, os.ErrNotExist) {
				return nil, fmt.Errorf("delete obsolete file %s: %w", delPath, err)
			}
			report.FilesDeleted++
		}
	}

	return report, nil
}
