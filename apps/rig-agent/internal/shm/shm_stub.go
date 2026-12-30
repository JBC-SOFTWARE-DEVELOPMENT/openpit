// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
//go:build !windows

package shm

type stubReader struct{}

// NewPlatformReader returns a stub reader on non-Windows hosts.
func NewPlatformReader() MemorySource {
	return &stubReader{}
}

func (s *stubReader) Read(_ string, _ []byte) (int, error) {
	return 0, ErrSharedMemoryUnsupported
}

func (s *stubReader) Close() error {
	return nil
}
