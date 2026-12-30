// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package shm

import (
	"errors"
	"strings"
	"sync"
)

var (
	// ErrSharedMemoryUnsupported is returned on non-Windows platforms by the stub reader.
	ErrSharedMemoryUnsupported = errors.New("shared memory reading is only supported on Windows")
	// ErrNotFound is returned when the named shared memory mapping cannot be opened.
	ErrNotFound = errors.New("shared memory mapping not found")
)

// MemorySource abstracts named shared memory snapshot reads for Windows SHM and test mocks.
type MemorySource interface {
	Read(name string, dst []byte) (int, error)
	Close() error
}

// altMappingName toggles the "Local\" prefix on non-Global mapping names.
func altMappingName(name string) string {
	if strings.HasPrefix(name, `Local\`) {
		return strings.TrimPrefix(name, `Local\`)
	}
	if !strings.HasPrefix(name, `Global\`) {
		return `Local\` + name
	}
	return ""
}

// ReadWithFallback attempts to read name, and if not found, tries with or without the "Local\" prefix.
func ReadWithFallback(src MemorySource, name string, dst []byte) (int, error) {
	n, err := src.Read(name, dst)
	if err == nil || !errors.Is(err, ErrNotFound) {
		return n, err
	}
	alt := altMappingName(name)
	if alt == "" {
		return 0, err
	}
	return src.Read(alt, dst)
}

// SnapshotReader is a thread-safe in-memory MemorySource implementation for tests.
type SnapshotReader struct {
	mu   sync.RWMutex
	maps map[string][]byte
}

// NewSnapshotReader returns an empty in-memory SnapshotReader.
func NewSnapshotReader() *SnapshotReader {
	return &SnapshotReader{
		maps: make(map[string][]byte),
	}
}

// Set stores an isolated copy of data under name.
func (s *SnapshotReader) Set(name string, data []byte) {
	cp := make([]byte, len(data))
	copy(cp, data)
	s.mu.Lock()
	s.maps[name] = cp
	s.mu.Unlock()
}

// Delete removes name from the snapshot reader.
func (s *SnapshotReader) Delete(name string) {
	s.mu.Lock()
	delete(s.maps, name)
	s.mu.Unlock()
}

// Read copies up to len(dst) bytes from name into dst.
func (s *SnapshotReader) Read(name string, dst []byte) (int, error) {
	s.mu.RLock()
	data, ok := s.maps[name]
	s.mu.RUnlock()
	if !ok {
		return 0, ErrNotFound
	}
	return copy(dst, data), nil
}

// Close clears references held by the snapshot reader.
func (s *SnapshotReader) Close() error {
	s.mu.Lock()
	s.maps = make(map[string][]byte)
	s.mu.Unlock()
	return nil
}
