// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package decoders

import (
	"fmt"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/ac"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/acc"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/acevo"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/ams2"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/iracing"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/lmu"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders/rf2"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

// TelemetryDecoder defines the unified contract for all 7 pure-Go sim telemetry decoders.
type TelemetryDecoder interface {
	SimID() protocol.SimID
	Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error)
	Experimental() bool
	OfflineCapable() bool
}

// Registry holds all registered sim decoders keyed by SimID.
type Registry struct {
	byID  map[protocol.SimID]TelemetryDecoder
	order []TelemetryDecoder
}

// NewRegistry creates a registry containing decoders for all 7 supported sims.
func NewRegistry(mem shm.MemorySource, lmuBaseURL string) *Registry {
	all := []TelemetryDecoder{
		ac.NewDecoder(mem),
		acc.NewDecoder(mem),
		iracing.NewDecoder(mem),
		ams2.NewDecoder(mem),
		rf2.NewDecoder(mem),
		lmu.NewDecoder(mem, lmuBaseURL),
		acevo.NewDecoder(mem),
	}
	byID := make(map[protocol.SimID]TelemetryDecoder, len(all))
	for _, d := range all {
		byID[d.SimID()] = d
	}
	return &Registry{
		byID:  byID,
		order: all,
	}
}

// Get returns the decoder registered for simID.
func (r *Registry) Get(simID protocol.SimID) (TelemetryDecoder, bool) {
	d, ok := r.byID[simID]
	return d, ok
}

// List returns all registered decoders in canonical order.
func (r *Registry) List() []TelemetryDecoder {
	out := make([]TelemetryDecoder, len(r.order))
	copy(out, r.order)
	return out
}

// Decode dispatches a decode request to the registered decoder for simID.
func (r *Registry) Decode(simID protocol.SimID, rigID string, nowMs int64) (*protocol.TelemetryFrame, error) {
	d, ok := r.byID[simID]
	if !ok {
		return nil, fmt.Errorf("no telemetry decoder registered for sim %q", simID)
	}
	return d.Decode(rigID, nowMs)
}

// DetectActiveSim probes all registered decoders in canonical order and returns
// the first simulator currently producing a valid telemetry frame.
func (r *Registry) DetectActiveSim(rigID string, nowMs int64) (protocol.SimID, *protocol.TelemetryFrame) {
	for _, d := range r.order {
		frame, err := d.Decode(rigID, nowMs)
		if err == nil && frame != nil {
			return d.SimID(), frame
		}
	}
	return "", nil
}
