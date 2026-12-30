// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package shm_test

import (
	"bytes"
	"errors"
	"runtime"
	"sync"
	"testing"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

func TestSnapshotReaderReadSetDelete(t *testing.T) {
	r := shm.NewSnapshotReader()
	defer r.Close()

	src := []byte{1, 2, 3, 4, 5, 6}
	r.Set("test_map", src)
	// Mutating original slice must not mutate snapshot.
	src[0] = 99

	dst := make([]byte, 10)
	n, err := r.Read("test_map", dst)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if n != 6 {
		t.Fatalf("got n=%d, want 6", n)
	}
	if !bytes.Equal(dst[:n], []byte{1, 2, 3, 4, 5, 6}) {
		t.Fatalf("got %v", dst[:n])
	}

	// Short buffer returns truncated copy without panic.
	short := make([]byte, 3)
	n, err = r.Read("test_map", short)
	if err != nil {
		t.Fatalf("short read error: %v", err)
	}
	if n != 3 || !bytes.Equal(short, []byte{1, 2, 3}) {
		t.Fatalf("got n=%d bytes=%v", n, short)
	}

	r.Delete("test_map")
	if _, err := r.Read("test_map", dst); !errors.Is(err, shm.ErrNotFound) {
		t.Fatalf("got err=%v, want ErrNotFound", err)
	}
}

func TestSnapshotReaderConcurrentAccess(t *testing.T) {
	r := shm.NewSnapshotReader()
	defer r.Close()

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			buf := make([]byte, 16)
			for j := 0; j < 50; j++ {
				r.Set("shared", []byte{byte(id), byte(j), 0xAA, 0xBB})
				_, _ = r.Read("shared", buf)
			}
		}(i)
	}
	wg.Wait()
}

func TestPlatformReaderNonWindowsReturnsUnsupported(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("non-Windows stub check")
	}
	r := shm.NewPlatformReader()
	defer r.Close()
	buf := make([]byte, 16)
	_, err := r.Read("acpmf_physics", buf)
	if !errors.Is(err, shm.ErrSharedMemoryUnsupported) {
		t.Fatalf("got err=%v, want ErrSharedMemoryUnsupported", err)
	}
}

type recordingSource struct {
	calls []string
	err   error
}

func (s *recordingSource) Read(name string, _ []byte) (int, error) {
	s.calls = append(s.calls, name)
	return 0, s.err
}
func (s *recordingSource) Close() error { return nil }

func TestReadWithFallbackOnlyRetriesNotFound(t *testing.T) {
	// Adding Local\ on ErrNotFound
	srcAdd := &recordingSource{err: shm.ErrNotFound}
	_, _ = shm.ReadWithFallback(srcAdd, "acpmf_physics", make([]byte, 4))
	if len(srcAdd.calls) != 2 || srcAdd.calls[0] != "acpmf_physics" || srcAdd.calls[1] != `Local\acpmf_physics` {
		t.Fatalf("unexpected add fallback calls: %v", srcAdd.calls)
	}

	// Stripping Local\ on ErrNotFound
	srcStrip := &recordingSource{err: shm.ErrNotFound}
	_, _ = shm.ReadWithFallback(srcStrip, `Local\IRSDKMemMapFileName`, make([]byte, 4))
	if len(srcStrip.calls) != 2 || srcStrip.calls[0] != `Local\IRSDKMemMapFileName` || srcStrip.calls[1] != "IRSDKMemMapFileName" {
		t.Fatalf("unexpected strip fallback calls: %v", srcStrip.calls)
	}

	// Non-ErrNotFound must NOT retry
	permErr := errors.New("access denied")
	srcPerm := &recordingSource{err: permErr}
	if _, err := shm.ReadWithFallback(srcPerm, "acpmf_physics", make([]byte, 4)); !errors.Is(err, permErr) {
		t.Fatalf("got err=%v, want %v", err, permErr)
	}
	if len(srcPerm.calls) != 1 {
		t.Fatalf("must not retry non-ErrNotFound error; calls=%v", srcPerm.calls)
	}
}
