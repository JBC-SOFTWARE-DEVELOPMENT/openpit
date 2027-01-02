// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package decoders_test

import (
	"testing"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/decoders"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/shm"
)

func TestRegistryContainsAllSevenSims(t *testing.T) {
	reg := decoders.NewRegistry(shm.NewSnapshotReader(), "http://127.0.0.1:6397")
	all := reg.List()
	if len(all) != 7 {
		t.Fatalf("got %d decoders, want 7", len(all))
	}

	for _, id := range protocol.AllSimIDs {
		d, ok := reg.Get(id)
		if !ok {
			t.Fatalf("missing decoder for %q", id)
		}
		if d.SimID() != id {
			t.Fatalf("decoder SimID() = %q, want %q", d.SimID(), id)
		}
		if id == protocol.SimACEvo && !d.Experimental() {
			t.Fatalf("expected ac-evo to be experimental")
		}
		if id != protocol.SimACEvo && d.Experimental() {
			t.Fatalf("did not expect %q to be experimental", id)
		}
		if id == protocol.SimIRacing && d.OfflineCapable() {
			t.Fatalf("expected iracing OfflineCapable() == false")
		}
		if id != protocol.SimIRacing && !d.OfflineCapable() {
			t.Fatalf("expected %q OfflineCapable() == true", id)
		}
	}

	if _, err := reg.Decode("gt7", "rig-1", 1000); err == nil {
		t.Fatal("expected error for unknown sim")
	}

	if sim, frame := reg.DetectActiveSim("rig-1", 1000); sim != "" || frame != nil {
		t.Fatalf("expected no active sim on empty snapshot reader, got sim=%q frame=%+v", sim, frame)
	}
}
