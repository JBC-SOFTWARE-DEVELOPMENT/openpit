/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useEffect, useRef } from "react";
import type { RigInputNavAction } from "./types.js";

export type GamepadNavAction = RigInputNavAction;
export type GamepadNavSource = "gamepad" | "keyboard" | "ws";

export interface UseGamepadNavigationOptions {
  onAction: (action: GamepadNavAction, source: GamepadNavSource) => void;
  enabled?: boolean;
  repeatDelayMs?: number;
  repeatIntervalMs?: number;
  axisThreshold?: number;
}

const DIRECTIONAL_ACTIONS = new Set<GamepadNavAction>(["up", "down", "left", "right"]);

export function mapKeyboardEventToNavAction(
  key: string,
  shiftKey = false,
): GamepadNavAction | null {
  switch (key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    case "Enter":
      return "confirm";
    case "Escape":
      return "back";
    case "Tab":
      return shiftKey ? "left" : "right";
    default:
      return null;
  }
}

export function extractPressedGamepadActions(
  gamepad: Gamepad | null | undefined,
  axisThreshold = 0.55,
): Set<GamepadNavAction> {
  const active = new Set<GamepadNavAction>();
  if (!gamepad || !gamepad.connected) return active;

  const isPressed = (idx: number): boolean => {
    const btn = gamepad.buttons[idx];
    return Boolean(btn && (btn.pressed || btn.value > 0.5));
  };

  if (isPressed(12)) active.add("up");
  if (isPressed(13)) active.add("down");
  if (isPressed(14)) active.add("left");
  if (isPressed(15)) active.add("right");
  if (isPressed(0)) active.add("confirm");
  if (isPressed(1)) active.add("back");
  if (isPressed(9)) active.add("menu");

  const axisX = gamepad.axes[0] ?? 0;
  const axisY = gamepad.axes[1] ?? 0;
  if (axisX < -axisThreshold) active.add("left");
  if (axisX > axisThreshold) active.add("right");
  if (axisY < -axisThreshold) active.add("up");
  if (axisY > axisThreshold) active.add("down");

  return active;
}

interface ActionHoldState {
  pressedAtMs: number;
  lastFiredAtMs: number;
}

export function useGamepadNavigation({
  onAction,
  enabled = true,
  repeatDelayMs = 380,
  repeatIntervalMs = 160,
  axisThreshold = 0.55,
}: UseGamepadNavigationOptions): void {
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      const action = mapKeyboardEventToNavAction(event.key, event.shiftKey);
      if (!action) return;
      event.preventDefault();
      onActionRef.current(action, "keyboard");
    };

    window.addEventListener("keydown", handleKeyDown);

    const held = new Map<GamepadNavAction, ActionHoldState>();
    let rafId: number | null = null;
    let disposed = false;

    const poll = () => {
      if (disposed) return;
      if (typeof navigator !== "undefined" && typeof navigator.getGamepads === "function") {
        const nowMs = performance.now();
        const combined = new Set<GamepadNavAction>();
        let pads: Array<Gamepad | null> = [];
        try {
          pads = Array.from(navigator.getGamepads() ?? []);
        } catch {
          pads = [];
        }
        for (const pad of pads) {
          for (const action of extractPressedGamepadActions(pad, axisThreshold)) {
            combined.add(action);
          }
        }

        for (const action of combined) {
          const prev = held.get(action);
          if (!prev) {
            held.set(action, { pressedAtMs: nowMs, lastFiredAtMs: nowMs });
            onActionRef.current(action, "gamepad");
          } else if (
            DIRECTIONAL_ACTIONS.has(action) &&
            nowMs - prev.pressedAtMs >= repeatDelayMs &&
            nowMs - prev.lastFiredAtMs >= repeatIntervalMs
          ) {
            prev.lastFiredAtMs = nowMs;
            onActionRef.current(action, "gamepad");
          }
        }

        for (const action of held.keys()) {
          if (!combined.has(action)) {
            held.delete(action);
          }
        }
      }

      if (typeof window.requestAnimationFrame === "function") {
        rafId = window.requestAnimationFrame(poll);
      }
    };

    if (typeof window.requestAnimationFrame === "function") {
      rafId = window.requestAnimationFrame(poll);
    }

    return () => {
      disposed = true;
      window.removeEventListener("keydown", handleKeyDown);
      if (rafId !== null && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [enabled, repeatDelayMs, repeatIntervalMs, axisThreshold]);
}
