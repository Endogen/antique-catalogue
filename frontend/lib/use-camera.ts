"use client";

import * as React from "react";

import { CAPTURE_MAX_SIZE, CAPTURE_QUALITY } from "@/lib/image-resize";

/** Not in TypeScript's DOM types yet; phones report them where they apply. */
type CameraCapabilities = MediaTrackCapabilities & {
  torch?: boolean;
  zoom?: { min: number; max: number };
};
type CameraConstraints = MediaTrackConstraintSet & { torch?: boolean; zoom?: number };

export type CameraShot = { file: File; thumbnail: Blob };
export type CameraStatus = "off" | "starting" | "live" | "unavailable";

const THUMBNAIL_SIZE = 224;

/** Browsers only offer the camera on https (or localhost). */
export const supportsLiveCamera = () =>
  typeof navigator !== "undefined" &&
  Boolean(navigator.mediaDevices?.getUserMedia) &&
  window.matchMedia("(pointer: coarse)").matches;

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not take the photo. Please try again."))),
      "image/jpeg",
      quality
    )
  );

const draw = (source: HTMLVideoElement | HTMLCanvasElement, width: number, height: number, longEdge: number) => {
  const scale = Math.min(1, longEdge / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
};

/**
 * The rear camera as a live picture inside the page.
 *
 * A shot is a frame of that picture, already at upload size. That skips the
 * phone's own camera app with its confirmation step, and the slow decoding of a
 * full camera file afterwards.
 */
export function useCamera(enabled: boolean) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const trackRef = React.useRef<MediaStreamTrack | null>(null);
  const [status, setStatus] = React.useState<CameraStatus>("off");
  const [hidden, setHidden] = React.useState(false);
  const [hasTorch, setHasTorch] = React.useState(false);
  const [torch, setTorch] = React.useState(false);
  const [zoomLevels, setZoomLevels] = React.useState<number[]>([]);
  const [zoom, setZoom] = React.useState(1);

  // Release the camera while the page is in the background: it drains the
  // battery, keeps the recording light on, and iOS ends the picture anyway.
  React.useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  React.useEffect(() => {
    if (!enabled) {
      setStatus("off");
      return;
    }
    if (hidden) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let wakeLock: WakeLockSentinel | null = null;
    setStatus("starting");

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: CAPTURE_MAX_SIZE },
            height: { ideal: Math.round((CAPTURE_MAX_SIZE * 3) / 4) }
          }
        });
        const video = videoRef.current;
        if (stopped || !video) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const track = stream.getVideoTracks()[0];
        trackRef.current = track;
        track.addEventListener("ended", () => { if (!stopped) setStatus("unavailable"); });
        const capabilities = (track.getCapabilities?.() ?? {}) as CameraCapabilities;
        setHasTorch(Boolean(capabilities.torch));
        setTorch(false);
        const range = capabilities.zoom;
        setZoomLevels(range ? [0.5, 1, 2, 3].filter((level) => level >= range.min && level <= range.max) : []);
        setZoom(1);
        video.srcObject = stream;
        await video.play();
        if (stopped) return;
        setStatus("live");
        // Keep the screen on between shots, where the browser allows it.
        const lock = await navigator.wakeLock?.request("screen").catch(() => null);
        if (stopped) void lock?.release();
        else wakeLock = lock ?? null;
      } catch {
        stream?.getTracks().forEach((track) => track.stop());
        if (!stopped) setStatus("unavailable");
      }
    };
    void start();

    return () => {
      stopped = true;
      trackRef.current = null;
      stream?.getTracks().forEach((track) => track.stop());
      void wakeLock?.release();
    };
  }, [enabled, hidden]);

  const apply = (constraint: CameraConstraints) =>
    trackRef.current?.applyConstraints({ advanced: [constraint] });

  const toggleTorch = async () => {
    try {
      await apply({ torch: !torch });
      setTorch(!torch);
    } catch { /* The light stays as it is. */ }
  };

  const changeZoom = async (level: number) => {
    try {
      await apply({ zoom: level });
      setZoom(level);
    } catch { /* The picture stays as it is. */ }
  };

  const capture = async (): Promise<CameraShot> => {
    const video = videoRef.current;
    if (!video?.videoWidth) throw new Error("Could not take the photo. Please try again.");
    const frame = draw(video, video.videoWidth, video.videoHeight, CAPTURE_MAX_SIZE);
    const small = draw(frame, frame.width, frame.height, THUMBNAIL_SIZE);
    const [photo, thumbnail] = await Promise.all([toJpeg(frame, CAPTURE_QUALITY), toJpeg(small, 0.7)]);
    const taken = new Date();
    const name = `photo-${taken.toISOString().slice(0, 19).replace(/[:T]/g, "-")}.jpg`;
    return { file: new File([photo], name, { type: "image/jpeg", lastModified: taken.getTime() }), thumbnail };
  };

  return { videoRef, status, capture, hasTorch, torch, toggleTorch, zoomLevels, zoom, changeZoom };
}
