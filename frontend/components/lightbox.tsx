"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

import { useI18n } from "@/components/i18n-provider";
import { useAuthenticatedImageUrl } from "@/lib/use-authenticated-image";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { usePhotoGestures } from "@/lib/use-photo-gestures";
import { cn } from "@/lib/utils";

type LightboxProps = {
  open: boolean;
  src: string | null;
  alt?: string;
  onClose: () => void;
  /** An extra control beside the close button. */
  action?: React.ReactNode;
  /**
   * Browsing through a set of photos. Previous/next buttons, the arrow keys
   * and horizontal swipes step through them; omit for a single photo.
   */
  navigation?: {
    index: number;
    total: number;
    onPrevious: () => void;
    onNext: () => void;
  };
};

const navButtonClassName =
  "absolute top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/45 text-white shadow-lg backdrop-blur-sm transition hover:bg-black/65 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/70";

export function Lightbox({ open, src, alt, onClose, action, navigation }: LightboxProps) {
  const { t } = useI18n();
  const resolvedSrc = useAuthenticatedImageUrl(src);
  const isOpen = open && Boolean(src);
  // Handles Escape, body scroll lock, focus containment and focus restore.
  const containerRef = useFocusTrap<HTMLDivElement>(isOpen, onClose);
  const labelId = React.useId();
  const canNavigate = Boolean(navigation && navigation.total > 1);

  // While the next photo loads, keep the current one on screen so the frame
  // and its buttons don't collapse and jump.
  const [displaySrc, setDisplaySrc] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (resolvedSrc) {
      setDisplaySrc(resolvedSrc);
    }
  }, [resolvedSrc]);
  React.useEffect(() => {
    if (!isOpen) {
      setDisplaySrc(null);
    }
  }, [isOpen]);
  const shownSrc = resolvedSrc ?? displaySrc;

  const { surfaceRef, photoRef, zoomed } = usePhotoGestures({
    photo: isOpen ? src : null,
    onPrevious: canNavigate ? navigation?.onPrevious : undefined,
    onNext: canNavigate ? navigation?.onNext : undefined,
    onDismiss: onClose
  });
  const setSurface = React.useCallback((element: HTMLDivElement | null) => {
    containerRef.current = element;
    surfaceRef(element);
  }, [containerRef, surfaceRef]);
  // Zooming in is for maker's marks and hairline cracks: fetch the full photo.
  // It takes the place of the smaller one at the same size, so nothing jumps.
  const [detail, setDetail] = React.useState<{ src: string; width: number; height: number } | null>(null);
  React.useEffect(() => {
    const image = photoRef.current?.querySelector("img");
    if (!zoomed || !src || !image) return;
    setDetail((current) =>
      current?.src === src ? current : { src, width: image.offsetWidth, height: image.offsetHeight }
    );
  }, [zoomed, src, photoRef]);
  const detailSrc = useAuthenticatedImageUrl(
    isOpen && src && detail?.src === src ? src.replace(/\/large\.jpg$/, "/original.jpg") : null
  );

  const showsDetail = detailSrc !== null && shownSrc === resolvedSrc;

  // Keep the latest callbacks for the key listener without re-binding it.
  const navigationRef = React.useRef(navigation);
  React.useEffect(() => {
    navigationRef.current = navigation;
  });

  React.useEffect(() => {
    if (!isOpen || !canNavigate) {
      return;
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        navigationRef.current?.onPrevious();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        navigationRef.current?.onNext();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [isOpen, canNavigate]);

  if (!isOpen) {
    return null;
  }

  // Rendered at the document root: an ancestor that creates its own stacking
  // context (such as the sticky photo column) would otherwise let the app
  // header paint over the lightbox.
  return createPortal(
    // The whole screen is the dialog, so the counter, close and arrow buttons
    // can sit at the screen's corners and edges (always visible, however tall
    // the photo) while staying inside the focus trap. A click on the dimmed
    // backdrop itself closes it.
    <div
      ref={setSurface}
      role="dialog"
      aria-modal="true"
      aria-label={alt ? undefined : t("Expanded image")}
      aria-labelledby={alt ? labelId : undefined}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex touch-none items-center overflow-hidden justify-center bg-stone-950/90 px-4 pb-6 pt-16 outline-hidden transition-opacity duration-200 starting:opacity-0 short:py-3 sm:px-20"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="pointer-events-none absolute inset-x-4 top-[max(env(safe-area-inset-top),1rem)] z-10 flex items-center justify-between gap-4">
        {canNavigate && navigation ? (
          <p
            className="rounded-full bg-white/10 px-3 py-1 text-sm font-medium tabular-nums text-white"
            aria-live="polite"
          >
            <span className="sr-only">
              {t("Photo {current} of {total}", {
                current: navigation.index + 1,
                total: navigation.total
              })}
            </span>
            <span aria-hidden="true">
              {navigation.index + 1} / {navigation.total}
            </span>
          </p>
        ) : (
          <span />
        )}
        <div className="pointer-events-auto flex items-center gap-2">
        {action}
        <button
          type="button"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white transition hover:bg-white/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/70"
          onClick={onClose}
          aria-label={t("Close image")}
        >
          <X className="h-5 w-5" />
        </button>
        </div>
      </div>

      {canNavigate && navigation ? (
        <>
          <button
            type="button"
            className={cn(navButtonClassName, "left-3 sm:left-5")}
            onClick={navigation.onPrevious}
            aria-label={t("Previous photo")}
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            className={cn(navButtonClassName, "right-3 sm:right-5")}
            onClick={navigation.onNext}
            aria-label={t("Next photo")}
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      ) : null}

      <figure className="max-h-full max-w-full rounded-2xl border border-white/10 bg-black/20 p-2 transition duration-300 ease-out starting:opacity-0 motion-safe:starting:scale-95 short:border-0 short:bg-transparent short:p-0">
        {shownSrc ? (
          <div ref={photoRef} className={cn("will-change-transform", zoomed ? "cursor-grab" : "cursor-zoom-in")}>
          <Image
            key={shownSrc}
            // The same picture with more detail: swap it in place, without a fade.
            src={showsDetail ? detailSrc : shownSrc}
            style={showsDetail && detail ? { width: detail.width, height: detail.height } : undefined}
            draggable={false}
            alt={alt ?? t("Expanded image")}
            width={1600}
            height={1200}
            className="max-h-[calc(100dvh-9rem)] w-auto max-w-full rounded-xl object-contain transition-opacity duration-200 starting:opacity-0 short:max-h-[calc(100dvh-1.5rem)]"
            unoptimized
          />
          </div>
        ) : (
          <p className="px-6 py-12 text-center text-sm text-panel-muted-foreground">
            {t("Loading image...")}
          </p>
        )}
        {alt ? (
          <figcaption id={labelId} className="mt-3 text-center text-xs text-panel-muted-foreground short:sr-only">
            {alt}
          </figcaption>
        ) : null}
      </figure>
    </div>,
    document.body
  );
}
