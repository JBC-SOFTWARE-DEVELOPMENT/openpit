// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
//go:build windows

package shm

import (
	"errors"
	"fmt"
	"runtime"
	"syscall"
	"unsafe"
)

const (
	fileMapRead     = 0x0004
	errFileNotFound = syscall.Errno(2)
	errPathNotFound = syscall.Errno(3)
	memoryInfoSize  = unsafe.Sizeof(memoryBasicInformation{})
)

var (
	kernel32             = syscall.NewLazyDLL("kernel32.dll")
	procOpenFileMappingW = kernel32.NewProc("OpenFileMappingW")
	procMapViewOfFile    = kernel32.NewProc("MapViewOfFile")
	procUnmapViewOfFile  = kernel32.NewProc("UnmapViewOfFile")
	procVirtualQuery     = kernel32.NewProc("VirtualQuery")
	procRtlMoveMemory    = kernel32.NewProc("RtlMoveMemory")
	procCloseHandle      = kernel32.NewProc("CloseHandle")
)

type memoryBasicInformation struct {
	BaseAddress       uintptr
	AllocationBase    uintptr
	AllocationProtect uint32
	PartitionID       uint16
	_                 uint16
	RegionSize        uintptr
	State             uint32
	Protect           uint32
	Type              uint32
}

type windowsReader struct{}

// NewPlatformReader returns the zero-CGO Windows kernel32 shared memory reader.
func NewPlatformReader() MemorySource {
	return &windowsReader{}
}

func openMapping(name string) (syscall.Handle, error) {
	utf16Name, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return 0, fmt.Errorf("encode mapping name %q: %w", name, err)
	}
	handle, _, callErr := procOpenFileMappingW.Call(
		fileMapRead,
		0,
		uintptr(unsafe.Pointer(utf16Name)),
	)
	if handle == 0 {
		if callErr == errFileNotFound || callErr == errPathNotFound {
			return 0, fmt.Errorf("%w: %s", ErrNotFound, name)
		}
		return 0, fmt.Errorf("open file mapping %q: %w", name, callErr)
	}
	return syscall.Handle(handle), nil
}

func openMappingWithFallback(name string) (syscall.Handle, error) {
	handle, err := openMapping(name)
	if err == nil || !errors.Is(err, ErrNotFound) {
		return handle, err
	}
	alt := altMappingName(name)
	if alt == "" {
		return 0, err
	}
	return openMapping(alt)
}

// Read opens the named Windows file mapping, bounds-checks its region size via VirtualQuery,
// and copies up to len(dst) bytes into dst via RtlMoveMemory without converting the OS-mapped
// address to unsafe.Pointer. Retries with/without "Local\" only on ErrNotFound.
func (w *windowsReader) Read(name string, dst []byte) (int, error) {
	handle, err := openMappingWithFallback(name)
	if err != nil {
		return 0, err
	}
	defer func() {
		_, _, _ = procCloseHandle.Call(uintptr(handle))
	}()
	if len(dst) == 0 {
		return 0, nil
	}

	viewAddr, _, callErr := procMapViewOfFile.Call(
		uintptr(handle),
		fileMapRead,
		0,
		0,
		0,
	)
	if viewAddr == 0 {
		return 0, fmt.Errorf("map view of file %q: %w", name, callErr)
	}
	defer func() {
		_, _, _ = procUnmapViewOfFile.Call(viewAddr)
	}()

	var mbi memoryBasicInformation
	ret, _, queryErr := procVirtualQuery.Call(
		viewAddr,
		uintptr(unsafe.Pointer(&mbi)),
		memoryInfoSize,
	)
	if ret == 0 || mbi.RegionSize == 0 {
		return 0, fmt.Errorf("virtual query %q: %w", name, queryErr)
	}

	toCopy := len(dst)
	if mbi.RegionSize < uintptr(toCopy) {
		toCopy = int(mbi.RegionSize)
	}
	if err := procRtlMoveMemory.Find(); err != nil {
		return 0, fmt.Errorf("find RtlMoveMemory: %w", err)
	}
	_, _, _ = syscall.SyscallN(
		procRtlMoveMemory.Addr(),
		uintptr(unsafe.Pointer(&dst[0])),
		viewAddr,
		uintptr(toCopy),
	)
	runtime.KeepAlive(dst)
	return toCopy, nil
}

func (w *windowsReader) Close() error {
	return nil
}
