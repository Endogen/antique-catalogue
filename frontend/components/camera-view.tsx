"use client";

import * as React from "react";
import { ArrowLeft, Check, Flashlight, FlashlightOff, ImagePlus, Loader2, Plus, Smartphone } from "lucide-react";

import { useI18n } from "@/components/i18n-provider";
import { UploadQueueButton } from "@/components/upload-queue";
import type { CameraShot, useCamera } from "@/lib/use-camera";
import { cn } from "@/lib/utils";

type CaptureMode = "new" | "same";

/** Lets the picture just taken shrink into the photo strip, to confirm the shot. */
const flyToStrip = (thumbnail: Blob, from: Element | null, to: Element | null) => {
  if (!from || !to || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const start = from.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  const url = URL.createObjectURL(thumbnail);
  const image = document.createElement("img");
  image.src = url;
  image.alt = "";
  image.setAttribute("aria-hidden", "true");
  Object.assign(image.style, {
    position: "fixed", zIndex: "60", left: `${start.left}px`, top: `${start.top}px`,
    width: `${start.width}px`, height: `${start.height}px`,
    objectFit: "cover", pointerEvents: "none", transformOrigin: "top left"
  });
  document.body.append(image);
  const scale = 56 / Math.max(1, start.width);
  const x = Math.min(end.right, window.innerWidth - 16) - 56 - start.left;
  image
    .animate(
      [
        { transform: "none", opacity: 0.95, borderRadius: "0px" },
        { transform: `translate(${x}px, ${end.top - start.top}px) scale(${scale})`, opacity: 0.2, borderRadius: "80px" }
      ],
      { duration: 360, easing: "cubic-bezier(0.3, 0, 0.2, 1)" }
    )
    .finished.catch(() => {})
    .finally(() => {
      image.remove();
      URL.revokeObjectURL(url);
    });
};

const roundButton =
  "flex h-11 min-w-11 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20 active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/70";

export function CameraView({
  camera,
  title,
  summary,
  strip,
  error,
  hasCurrentItem,
  canReview,
  onShot,
  onError,
  onExit,
  onReview,
  onUseCameraApp
}: {
  camera: ReturnType<typeof useCamera>;
  title: string;
  summary: string;
  strip: React.ReactNode;
  error: string | null;
  hasCurrentItem: boolean;
  canReview: boolean;
  onShot: (shot: CameraShot, mode: CaptureMode) => void;
  onError: (message: string) => void;
  onExit: () => void;
  onReview: () => void;
  onUseCameraApp: () => void;
}) {
  const { t } = useI18n();
  const frameRef = React.useRef<HTMLDivElement>(null);
  const stripRef = React.useRef<HTMLDivElement>(null);
  const flashRef = React.useRef<HTMLDivElement>(null);
  const takingRef = React.useRef(false);
  const { videoRef, status, capture, hasTorch, torch, toggleTorch, zoomLevels, zoom, changeZoom } = camera;
  const live = status === "live";

  const shoot = async (mode: CaptureMode) => {
    // Ignores the second half of an accidental double tap, nothing longer.
    if (!live || takingRef.current) return;
    takingRef.current = true;
    navigator.vibrate?.(12);
    flashRef.current?.animate([{ opacity: 0.85 }, { opacity: 0 }], { duration: 220, easing: "ease-out" });
    try {
      const shot = await capture();
      flyToStrip(shot.thumbnail, frameRef.current, stripRef.current);
      onShot(shot, mode);
    } catch (cause) {
      onError((cause as Error).message);
    } finally {
      takingRef.current = false;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white short:flex-row">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2 px-3 pb-2 pt-[max(env(safe-area-inset-top),0.75rem)]">
          <button type="button" className={roundButton} onClick={onExit} aria-label={t("Exit")}>
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1 px-1">
            <p className="truncate font-display text-lg leading-tight">{title}</p>
            <p className="truncate text-xs text-white/70 tabular-nums" aria-live="polite">{summary}</p>
          </div>
          <UploadQueueButton />
          {hasTorch ? (
            <button
              type="button"
              className={cn(roundButton, torch && "bg-amber-300 text-stone-950 hover:bg-amber-200")}
              onClick={() => void toggleTorch()}
              aria-pressed={torch}
              aria-label={t("Light")}
            >
              {torch ? <Flashlight className="h-5 w-5" /> : <FlashlightOff className="h-5 w-5" />}
            </button>
          ) : null}
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          <div ref={frameRef} className="relative h-full w-full">
            {/* The whole frame stays visible, so the photo is exactly what is shown. */}
            <video
              ref={videoRef}
              className={cn("h-full w-full object-contain transition-opacity duration-300", live ? "opacity-100" : "opacity-0")}
              playsInline
              muted
              aria-label={t("Camera picture")}
            />
            <div ref={flashRef} className="pointer-events-none absolute inset-0 bg-white opacity-0" />
          </div>
          {live ? null : (
            <p className="absolute flex items-center gap-2 text-sm text-white/70" role="status">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("Starting the camera...")}
            </p>
          )}
          {zoomLevels.length > 1 ? (
            <div className="absolute bottom-3 flex gap-1 rounded-full bg-black/45 p-1 backdrop-blur-sm">
              {zoomLevels.map((level) => (
                <button
                  key={level}
                  type="button"
                  className={cn(
                    "h-9 min-w-9 rounded-full px-2 text-xs font-medium tabular-nums transition",
                    zoom === level ? "bg-white text-black" : "text-white hover:bg-white/15"
                  )}
                  aria-pressed={zoom === level}
                  aria-label={t("Zoom {level}", { level: `${level}×` })}
                  onClick={() => void changeZoom(level)}
                >
                  {level}×
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="space-y-3 px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-3 short:flex short:w-80 short:flex-col short:justify-center">
        <div ref={stripRef} className="min-h-14">{strip}</div>
        {error ? (
          <p role="alert" className="rounded-xl bg-rose-950/80 px-4 py-2 text-sm text-rose-100">{t(error)}</p>
        ) : null}
        <div className="flex gap-3">
          <button
            type="button"
            disabled={!live}
            className="flex h-20 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full bg-white text-base font-medium text-stone-950 transition active:scale-95 disabled:opacity-40 focus-visible:outline-hidden focus-visible:ring-4 focus-visible:ring-amber-300"
            onClick={() => void shoot("new")}
          >
            <Plus className="h-5 w-5" />
            {t("New Item")}
          </button>
          {hasCurrentItem ? (
            <button
              type="button"
              disabled={!live}
              className="flex h-20 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full bg-white/15 text-base font-medium ring-2 ring-inset ring-white/70 transition duration-200 ease-out active:scale-95 disabled:opacity-40 starting:opacity-0 motion-safe:starting:scale-90 focus-visible:outline-hidden focus-visible:ring-4 focus-visible:ring-amber-300"
              onClick={() => void shoot("same")}
            >
              <ImagePlus className="h-5 w-5" />
              {t("Same Item")}
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className={cn(roundButton, "shrink-0 gap-2 px-4 text-sm", !canReview && "flex-1")} onClick={onUseCameraApp}>
            <Smartphone className="h-4 w-4" />
            {t("Camera app")}
          </button>
          {canReview ? (
            <button type="button" className={cn(roundButton, "min-w-0 flex-1 gap-2 px-4 text-sm font-medium")} onClick={onReview}>
              <Check className="h-4 w-4 shrink-0" />
              <span className="truncate">{t("Done — Review drafts")}</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
