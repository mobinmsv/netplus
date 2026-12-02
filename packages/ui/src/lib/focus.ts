import type * as React from "react";

/**
 * Focus helpers shared by the overlay components (Dialog, Sheet).
 *
 * The project does not use a focus-trap library: these are the two behaviours
 * WCAG 2.4.3 / 2.1.2 require from a modal overlay, implemented on the panel
 * that already has `aria-modal="true"`.
 */

export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "object",
  "embed",
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** Visible, enabled tab stops inside `root`, in DOM order. */
export function focusableWithin(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.hasAttribute("disabled") || element.getAttribute("aria-hidden") === "true") return false;
    if (element.getClientRects().length === 0) return false;
    return getComputedStyle(element).visibility !== "hidden";
  });
}

/** Focus the first meaningful control in an overlay; the panel itself is the fallback. */
export function focusFirstWithin(root: HTMLElement | null): void {
  if (!root) return;
  const preferred = root.querySelector<HTMLElement>("[data-autofocus]");
  const target = preferred ?? focusableWithin(root)[0] ?? root;
  target.focus({ preventScroll: true });
}

/**
 * Keep Tab / Shift+Tab inside a modal panel. Call from the panel's onKeyDown;
 * Escape and other keys are handled by the caller.
 */
export function trapTabKey(event: React.KeyboardEvent<HTMLElement>, root: HTMLElement | null): void {
  if (event.key !== "Tab" || !root) return;
  const stops = focusableWithin(root);
  if (stops.length === 0) {
    event.preventDefault();
    root.focus({ preventScroll: true });
    return;
  }
  const first = stops[0]!;
  const last = stops[stops.length - 1]!;
  const active = document.activeElement as HTMLElement | null;
  const inside = active ? root.contains(active) : false;
  if (!inside) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}
