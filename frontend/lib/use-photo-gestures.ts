"use client";

import * as React from "react";

type Point = { x: number; y: number };
type Options = {
  /** Resets the zoom whenever it changes, e.g. the photo's address. */
  photo: string | null;
  onPrevious?: () => void;
  onNext?: () => void;
  onDismiss: () => void;
};

const MAX_SCALE = 6;
const DOUBLE_TAP_SCALE = 2.5;
const DOUBLE_TAP_MS = 300;
/** A shorter movement is a tap, or a swipe the user took back. */
const SWIPE_PX = 50;
const DISMISS_PX = 110;

/**
 * Touch and mouse gestures for a photo shown on its own: pinch, double tap and
 * wheel zoom towards the finger, a zoomed photo can be moved around, and an
 * unzoomed one follows the finger to the next photo or down to close.
 *
 * Attach `surfaceRef` to the whole screen and `photoRef` to the moving element.
 * Positions are written straight to the element, so no frame waits for React.
 */
export function usePhotoGestures({ photo, onPrevious, onNext, onDismiss }: Options) {
  const [surface, surfaceRef] = React.useState<HTMLElement | null>(null);
  const photoRef = React.useRef<HTMLDivElement>(null);
  const [zoomed, setZoomed] = React.useState(false);
  const view = React.useRef({ scale: 1, x: 0, y: 0 });

  const show = React.useCallback((next: { scale: number; x: number; y: number }, animate = false) => {
    const element = photoRef.current;
    if (!element) return;
    if (next.scale > 1) {
      // Never let the photo be pushed off the screen.
      const limitX = Math.max(0, (element.offsetWidth * next.scale - window.innerWidth) / 2 + 24);
      const limitY = Math.max(0, (element.offsetHeight * next.scale - window.innerHeight) / 2 + 24);
      next = {
        scale: next.scale,
        x: Math.min(limitX, Math.max(-limitX, next.x)),
        y: Math.min(limitY, Math.max(-limitY, next.y))
      };
    }
    view.current = next;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    element.style.transition = animate && !still ? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" : "none";
    element.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    setZoomed(next.scale > 1);
  }, []);

  React.useEffect(() => show({ scale: 1, x: 0, y: 0 }), [photo, show]);

  const swipe = React.useEffectEvent((offset: Point) => {
    const horizontal = Math.abs(offset.x) > Math.abs(offset.y);
    if (horizontal && offset.x > SWIPE_PX && onPrevious) onPrevious();
    else if (horizontal && offset.x < -SWIPE_PX && onNext) onNext();
    else if (!horizontal && offset.y > DISMISS_PX) return onDismiss();
    show({ scale: 1, x: 0, y: 0 }, true);
  });

  React.useEffect(() => {
    if (!surface) return;
    const pointers = new Map<number, Point>();
    let start: Point | null = null;
    let moved = false;
    let pinched = false;
    let lastTap = { at: 0, x: 0, y: 0 };

    const zoomTo = (scale: number, at: Point, animate = false) => {
      const element = photoRef.current;
      if (!element) return;
      scale = Math.min(MAX_SCALE, Math.max(1, scale));
      if (scale === 1) return show({ scale: 1, x: 0, y: 0 }, animate);
      const { scale: from, x, y } = view.current;
      const box = element.getBoundingClientRect();
      // The point under the finger stays under the finger.
      const dx = at.x - (box.left + box.width / 2);
      const dy = at.y - (box.top + box.height / 2);
      show({ scale, x: x + dx * (1 - scale / from), y: y + dy * (1 - scale / from) }, animate);
    };

    const isControl = (event: Event) => (event.target as Element).closest("button, a") !== null;

    const down = (event: PointerEvent) => {
      if (isControl(event) || (event.pointerType === "mouse" && event.button !== 0)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        start = { x: event.clientX, y: event.clientY };
        moved = false;
        pinched = false;
      } else pinched = true;
    };

    const move = (event: PointerEvent) => {
      const previous = pointers.get(event.pointerId);
      if (!previous || !start) return;
      const current = { x: event.clientX, y: event.clientY };
      if (pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== event.pointerId)![1];
        const before = Math.hypot(previous.x - other.x, previous.y - other.y);
        const after = Math.hypot(current.x - other.x, current.y - other.y);
        pointers.set(event.pointerId, current);
        if (before > 0) zoomTo(view.current.scale * (after / before), { x: (current.x + other.x) / 2, y: (current.y + other.y) / 2 });
        return;
      }
      pointers.set(event.pointerId, current);
      if (Math.hypot(current.x - start.x, current.y - start.y) > 8) moved = true;
      if (!moved) return;
      const { scale, x, y } = view.current;
      if (scale > 1) show({ scale, x: x + current.x - previous.x, y: y + current.y - previous.y });
      else if (!pinched) show({ scale: 1, x: current.x - start.x, y: Math.max(0, current.y - start.y) * 0.6 });
    };

    const up = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId) || pointers.size > 0 || !start) return;
      const offset = { x: event.clientX - start.x, y: event.clientY - start.y };
      start = null;
      if (event.type === "pointercancel") return show({ scale: 1, x: 0, y: 0 }, true);
      if (pinched) {
        if (view.current.scale < 1.1) show({ scale: 1, x: 0, y: 0 }, true);
        return;
      }
      if (moved) {
        if (view.current.scale === 1) swipe(offset);
        return;
      }
      const at = { x: event.clientX, y: event.clientY };
      const isDouble = event.timeStamp - lastTap.at < DOUBLE_TAP_MS && Math.hypot(at.x - lastTap.x, at.y - lastTap.y) < 30;
      lastTap = isDouble ? { at: 0, x: 0, y: 0 } : { at: event.timeStamp, ...at };
      if (isDouble && photoRef.current?.contains(event.target as Node)) {
        zoomTo(view.current.scale > 1 ? 1 : DOUBLE_TAP_SCALE, at, true);
      }
    };

    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomTo(view.current.scale * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002)), { x: event.clientX, y: event.clientY });
    };
    // A drag that ends on the backdrop must not also count as a click that closes.
    const click = (event: MouseEvent) => { if (moved || pinched) event.stopPropagation(); };

    surface.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    surface.addEventListener("wheel", wheel, { passive: false });
    surface.addEventListener("click", click, true);
    return () => {
      surface.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      surface.removeEventListener("wheel", wheel);
      surface.removeEventListener("click", click, true);
    };
  }, [surface, show]);

  return { surfaceRef, photoRef, zoomed };
}
