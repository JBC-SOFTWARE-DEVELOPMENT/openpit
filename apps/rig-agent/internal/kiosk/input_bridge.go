// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package kiosk

import (
	"maps"
	"sync"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

const defaultDebounce = 180 * time.Millisecond

// InputAction matches the rig.input_nav action enum in @openpit/protocol.
type InputAction string

const (
	ActionUp      InputAction = "up"
	ActionDown    InputAction = "down"
	ActionLeft    InputAction = "left"
	ActionRight   InputAction = "right"
	ActionConfirm InputAction = "confirm"
	ActionBack    InputAction = "back"
	ActionMenu    InputAction = "menu"
)

// AllInputActions lists valid kiosk navigation actions in canonical protocol order.
var AllInputActions = []InputAction{
	ActionUp,
	ActionDown,
	ActionLeft,
	ActionRight,
	ActionConfirm,
	ActionBack,
	ActionMenu,
}

// IsValid reports whether a matches one of the @openpit/protocol rig.input_nav actions.
func (a InputAction) IsValid() bool {
	switch a {
	case ActionUp, ActionDown, ActionLeft, ActionRight, ActionConfirm, ActionBack, ActionMenu:
		return true
	default:
		return false
	}
}

// ButtonEvent represents a normalized DirectInput, XInput, or HID button transition.
type ButtonEvent struct {
	Source    string
	Button    string
	Pressed   bool
	Timestamp time.Time
}

// ButtonMapping maps physical wheel/controller button names to kiosk navigation actions.
type ButtonMapping struct {
	Bindings map[string]InputAction
	Debounce time.Duration
}

// DefaultButtonMapping returns standard wheel d-pad and gamepad bindings.
func DefaultButtonMapping() ButtonMapping {
	return ButtonMapping{
		Debounce: defaultDebounce,
		Bindings: map[string]InputAction{
			"dpad_up":      ActionUp,
			"dpad_down":    ActionDown,
			"dpad_left":    ActionLeft,
			"dpad_right":   ActionRight,
			"button_a":     ActionConfirm,
			"paddle_right": ActionConfirm,
			"confirm":      ActionConfirm,
			"button_b":     ActionBack,
			"paddle_left":  ActionBack,
			"back":         ActionBack,
			"button_start": ActionMenu,
			"menu":         ActionMenu,
		},
	}
}

// Resolve looks up a source-scoped binding ("source:button") before falling back to "button".
func (m ButtonMapping) Resolve(source, button string) (InputAction, bool) {
	if source != "" {
		if a, ok := m.Bindings[source+":"+button]; ok && a.IsValid() {
			return a, true
		}
	}
	a, ok := m.Bindings[button]
	if !ok || !a.IsValid() {
		return "", false
	}
	return a, true
}

// InputBridge converts raw wheel/gamepad events into debounced protocol.RigInputNav messages.
type InputBridge interface {
	HandleEvent(ev ButtonEvent) (protocol.RigInputNav, bool)
	Events() <-chan protocol.RigInputNav
	Close() error
}

type bridge struct {
	rigID   string
	mapping ButtonMapping
	events  chan protocol.RigInputNav

	mu        sync.Mutex
	closed    bool
	lastFired map[InputAction]time.Time
}

// NewInputBridge creates a debounced InputBridge emitting rig.input_nav events.
func NewInputBridge(rigID string, mapping ButtonMapping, bufferSize int) InputBridge {
	if mapping.Bindings == nil {
		mapping = DefaultButtonMapping()
	} else {
		mapping.Bindings = maps.Clone(mapping.Bindings)
	}
	if mapping.Debounce < 0 {
		mapping.Debounce = 0
	}
	if bufferSize <= 0 {
		bufferSize = 16
	}
	return &bridge{
		rigID:     rigID,
		mapping:   mapping,
		events:    make(chan protocol.RigInputNav, bufferSize),
		lastFired: make(map[InputAction]time.Time),
	}
}

func (b *bridge) HandleEvent(ev ButtonEvent) (protocol.RigInputNav, bool) {
	if !ev.Pressed {
		return protocol.RigInputNav{}, false
	}
	action, ok := b.mapping.Resolve(ev.Source, ev.Button)
	if !ok {
		return protocol.RigInputNav{}, false
	}
	ts := ev.Timestamp
	if ts.IsZero() {
		ts = time.Now()
	}

	b.mu.Lock()
	if b.closed {
		b.mu.Unlock()
		return protocol.RigInputNav{}, false
	}
	if last, seen := b.lastFired[action]; seen && b.mapping.Debounce > 0 {
		if ts.Sub(last) < b.mapping.Debounce {
			b.mu.Unlock()
			return protocol.RigInputNav{}, false
		}
	}
	msg := protocol.NewRigInputNav(b.rigID, string(action), ev.Source, ts.UnixMilli())
	queued := false
	select {
	case b.events <- msg:
		b.lastFired[action] = ts
		queued = true
	default:
	}
	b.mu.Unlock()

	if !queued {
		return protocol.RigInputNav{}, false
	}
	return msg, true
}

func (b *bridge) Events() <-chan protocol.RigInputNav {
	return b.events
}

func (b *bridge) Close() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if !b.closed {
		b.closed = true
		close(b.events)
	}
	return nil
}
