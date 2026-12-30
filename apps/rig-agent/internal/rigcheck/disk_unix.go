// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
//go:build !windows

package rigcheck

import (
	"fmt"
	"syscall"
)

func diskFreeBytes(path string) (uint64, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(path, &stat); err != nil {
		return 0, fmt.Errorf("statfs %q: %w", path, err)
	}
	if stat.Bsize <= 0 {
		return 0, fmt.Errorf("invalid filesystem block size %d for %q", stat.Bsize, path)
	}
	return stat.Bavail * uint64(stat.Bsize), nil
}
