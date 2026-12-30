// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package kiosk

import (
	"testing"
	"time"
)

func TestInputActionValidationMatchesProtocol(t *testing.T) {
	want := []InputAction{"up", "down", "left", "right", "confirm", "back", "menu"}
	if len(AllInputActions) != len(want) {
		t.Fatalf("AllInputActions len = %d, want %d", len(AllInputActions), len(want))
	}
	for i, a := range want {
		if AllInputActions[i] != a {
			t.Fatalf("AllInputActions[%d] = %q, want %q", i, AllInputActions[i], a)
		}
		if !a.IsValid() {
			t.Fatalf("expected action %q to be valid", a)
		}
	}
	if InputAction("jump").IsValid() || InputAction("").IsValid() {
		t.Fatal("expected invalid actions to return false")
	}
}

func TestInputBridgeMappingAndDebounce(t *testing.T) {
	mapping := DefaultButtonMapping()
	mapping.Debounce = 200 * time.Millisecond
	mapping.Bindings["wheel_0:btn_7"] = ActionMenu

	bridge := NewInputBridge("rig-1", mapping, 8)
	defer bridge.Close()

	base := time.Date(2026, 12, 30, 1, 0, 0, 0, time.UTC)

	// Release events never trigger nav.
	if _, ok := bridge.HandleEvent(ButtonEvent{
		Source:    "directinput",
		Button:    "dpad_up",
		Pressed:   false,
		Timestamp: base,
	}); ok {
		t.Fatal("expected release event to be ignored")
	}

	// First press emits rig.input_nav.
	msg, ok := bridge.HandleEvent(ButtonEvent{
		Source:    "directinput",
		Button:    "dpad_up",
		Pressed:   true,
		Timestamp: base,
	})
	if !ok {
		t.Fatal("expected first dpad_up press to emit event")
	}
	if msg.Type != "rig.input_nav" || msg.RigID != "rig-1" || msg.Action != "up" || msg.Source != "directinput" || msg.TimestampMs != base.UnixMilli() {
		t.Fatalf("unexpected nav message: %+v", msg)
	}

	// Noisy bounce within debounce window is dropped.
	if _, ok := bridge.HandleEvent(ButtonEvent{
		Source:    "directinput",
		Button:    "dpad_up",
		Pressed:   true,
		Timestamp: base.Add(50 * time.Millisecond),
	}); ok {
		t.Fatal("expected bounced dpad_up within debounce window to be dropped")
	}

	// Different action is NOT blocked by dpad_up debounce.
	if nav, ok := bridge.HandleEvent(ButtonEvent{
		Source:    "xinput",
		Button:    "button_a",
		Pressed:   true,
		Timestamp: base.Add(60 * time.Millisecond),
	}); !ok || nav.Action != "confirm" {
		t.Fatalf("expected confirm to fire independently, got ok=%v nav=%+v", ok, nav)
	}

	// After debounce window elapses, dpad_up fires again.
	if nav, ok := bridge.HandleEvent(ButtonEvent{
		Source:    "directinput",
		Button:    "dpad_up",
		Pressed:   true,
		Timestamp: base.Add(200 * time.Millisecond),
	}); !ok || nav.Action != "up" {
		t.Fatalf("expected dpad_up after debounce window, got ok=%v nav=%+v", ok, nav)
	}

	// Source-specific binding takes precedence.
	if nav, ok := bridge.HandleEvent(ButtonEvent{
		Source:    "wheel_0",
		Button:    "btn_7",
		Pressed:   true,
		Timestamp: base.Add(250 * time.Millisecond),
	}); !ok || nav.Action != "menu" {
		t.Fatalf("expected source-scoped menu binding, got ok=%v nav=%+v", ok, nav)
	}

	// Unknown button ignored.
	if _, ok := bridge.HandleEvent(ButtonEvent{
		Source:    "hid",
		Button:    "unknown_99",
		Pressed:   true,
		Timestamp: base.Add(300 * time.Millisecond),
	}); ok {
		t.Fatal("expected unknown button to be ignored")
	}

	// Verify all 4 emitted messages arrived on Events channel in order.
	wantActions := []string{"up", "confirm", "up", "menu"}
	for i, want := range wantActions {
		select {
		case got := <-bridge.Events():
			if got.Action != want {
				t.Fatalf("event %d action = %q, want %q", i, got.Action, want)
			}
		default:
			t.Fatalf("expected queued event %d (%s) on Events()", i, want)
		}
	}
	select {
	case extra := <-bridge.Events():
		t.Fatalf("unexpected extra queued event: %+v", extra)
	default:
	}
}

func TestInputBridgeClonesBindingsAndDoesNotDebounceDroppedEvents(t *testing.T) {
	bindings := map[string]InputAction{"dpad_up": ActionUp}
	mapping := ButtonMapping{
		Bindings: bindings,
		Debounce: 200 * time.Millisecond,
	}
	bridge := NewInputBridge("rig-2", mapping, 1)
	defer bridge.Close()

	// Mutating caller map after construction must not affect bridge.
	bindings["dpad_up"] = ActionDown
	base := time.Date(2026, 12, 30, 1, 0, 0, 0, time.UTC)

	msg, ok := bridge.HandleEvent(ButtonEvent{Source: "hid", Button: "dpad_up", Pressed: true, Timestamp: base})
	if !ok || msg.Action != "up" {
		t.Fatalf("expected cloned binding action 'up', got ok=%v msg=%+v", ok, msg)
	}

	// Buffer is now full (cap 1); a different action must return ok=false and NOT update lastFired.
	mapping2 := ButtonMapping{
		Bindings: map[string]InputAction{"dpad_up": ActionUp, "dpad_down": ActionDown},
		Debounce: 200 * time.Millisecond,
	}
	b2 := NewInputBridge("rig-3", mapping2, 1)
	defer b2.Close()
	if _, ok := b2.HandleEvent(ButtonEvent{Source: "hid", Button: "dpad_up", Pressed: true, Timestamp: base}); !ok {
		t.Fatal("expected initial dpad_up to succeed")
	}
	if _, ok := b2.HandleEvent(ButtonEvent{Source: "hid", Button: "dpad_down", Pressed: true, Timestamp: base}); ok {
		t.Fatal("expected dpad_down to be dropped when buffer is full")
	}
	// Drain buffer and retry dpad_down within debounce window: must succeed because drop did not consume debounce.
	<-b2.Events()
	if nav, ok := b2.HandleEvent(ButtonEvent{Source: "hid", Button: "dpad_down", Pressed: true, Timestamp: base.Add(10 * time.Millisecond)}); !ok || nav.Action != "down" {
		t.Fatalf("expected dropped dpad_down not to update lastFired, got ok=%v nav=%+v", ok, nav)
	}
}

func TestValidateKioskURL(t *testing.T) {
	if err := ValidateKioskURL("http://127.0.0.1:4100/kiosk/rig-1"); err != nil {
		t.Fatalf("unexpected error for http url: %v", err)
	}
	if err := ValidateKioskURL("https://venue.example.com/kiosk"); err != nil {
		t.Fatalf("unexpected error for https url: %v", err)
	}
	if err := ValidateKioskURL("javascript:alert(1)"); err == nil {
		t.Fatal("expected error for javascript: scheme")
	}
	if err := ValidateKioskURL(""); err == nil {
		t.Fatal("expected error for empty url")
	}
}
