"use client";

import { enqueuePhoto, scheduleUpload, type UploadResult } from "@/lib/upload-queue";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  Trash2,
  Video,
  Zap,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  collectionApi,
  imageApi,
  isApiError,
  itemApi,
  type CollectionResponse,
  type ItemResponse,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { storageGet, storageSet } from "@/lib/storage";
import { useQuery } from "@tanstack/react-query";

import { AuthenticatedImage } from "@/components/authenticated-image";
import { CameraView } from "@/components/camera-view";
import { useI18n } from "@/components/i18n-provider";
import { Lightbox } from "@/components/lightbox";
import { supportsLiveCamera, useCamera, type CameraShot } from "@/lib/use-camera";
import { cn } from "@/lib/utils";
import { createUuid } from "@/lib/uuid";
import { SectionHeading } from "@/components/ui/typography";
import { Alert } from "@/components/ui/alert";
import { useImmersiveShell } from "@/components/app-shell";
import { UploadQueueButton } from "@/components/upload-queue";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

const CAMERA_KEY = "antique_capture_camera";

type CapturedImage = {
  id: string;
  imageId: number;
  /** The upload that produced it, when it was taken in this session. */
  uploadId?: string;
  previewUrl?: string;
};

type CapturedItem = {
  itemId: number;
  name: string;
  images: CapturedImage[];
};

/**
 * A shot that has been taken but whose upload has not come back yet. It is
 * rendered from a local object URL so the photo appears the moment it is
 * taken, instead of after the round trip.
 */
type PendingShot = {
  id: string;
  previewUrl: string;
  mode: "new" | "same";
};

type CaptureState = {
  status: "pick-collection" | "capturing" | "reviewing";
  collections: CollectionResponse[];
  collectionsLoading: boolean;
  collectionsError: string | null;
  selectedCollection: CollectionResponse | null;
  items: CapturedItem[];
  currentItemId: number | null;
  currentUploadId: string | null;
  pendingShots: PendingShot[];
  uploadError: string | null;
  uploadErrorId: string | null;
  stats: { items: number; images: number };
  existingDrafts: ItemResponse[];
  existingDraftsLoading: boolean;
  existingDraftsHasMore: boolean;
};

/** Taken in the page's own camera: a small local copy saves downloading it again. */
function ShotImage({ image, alt, className }: { image: CapturedImage; alt: string; className: string }) {
  if (image.previewUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={image.previewUrl} alt={alt} className={className} />;
  }
  return <AuthenticatedImage src={imageApi.url(image.imageId, "thumb")} alt={alt} className={className} />;
}

/* ------------------------------------------------------------------ */
/*  Collection Picker                                                  */
/* ------------------------------------------------------------------ */

function CollectionPicker({
  collections,
  loading,
  error,
  onSelect,
  onRetry,
}: {
  collections: CollectionResponse[];
  loading: boolean;
  error: string | null;
  onSelect: (c: CollectionResponse) => void;
  onRetry: () => void;
}) {
  const { t } = useI18n();

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-muted text-brand">
            <Zap className="h-8 w-8" />
          </div>
          <SectionHeading as="h1" className="mt-4">
            {t("Speed Capture")}
          </SectionHeading>
          <p className="mt-2 text-sm text-muted-strong">
            {t("Pick a collection to start capturing. You can add metadata later.")}
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-brand" />
          </div>
        ) : error ? (
          <Alert className="p-4 space-y-3 text-center">
            <p className="text-sm text-destructive">{t(error)}</p>
            <Button size="sm" variant="outline" onClick={onRetry}>
              {t("Try again")}
            </Button>
          </Alert>
        ) : collections.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-border bg-card p-6 text-center">
            <p className="text-sm text-muted-strong">
              {t("No collections yet. Create one first.")}
            </p>
            <Button size="sm" variant="secondary" asChild>
              <Link href="/collections/new">{t("Create collection")}</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-2 stagger">
            {collections.map((c) => (
              <button
                key={c.id}
                type="button"
                className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left shadow-xs transition hover:border-brand-border hover:bg-brand-muted/50 active:scale-[0.98]"
                onClick={() => onSelect(c)}
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted text-muted-foreground">
                  {c.cover_image_id ? (
                    <AuthenticatedImage src={imageApi.url(c.cover_image_id, "thumb")} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <Layers className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {c.name}
                  </p>
                  {c.description ? (
                    <p className="truncate text-xs text-muted-foreground">
                      {c.description}
                    </p>
                  ) : null}
                </div>
                <ChevronDown className="h-4 w-4 -rotate-90 text-muted-subtle" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Thumbnail Strip                                                    */
/* ------------------------------------------------------------------ */

function ThumbnailStrip({
  items,
  currentItemId,
  pendingShots,
  onOpen,
}: {
  items: CapturedItem[];
  currentItemId: number | null;
  pendingShots: PendingShot[];
  onOpen: (image: CapturedImage) => void;
}) {
  const { t } = useI18n();
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const currentItem = items.find((i) => i.itemId === currentItemId);
  const confirmed = currentItem?.images ?? [];

  React.useEffect(() => {
    const strip = scrollRef.current;
    strip?.scrollTo?.({ left: strip.scrollWidth, behavior: "smooth" });
  }, [confirmed.length, pendingShots.length]);

  if (confirmed.length === 0 && pendingShots.length === 0) return null;

  return (
    <div
      ref={scrollRef}
      className="flex gap-2 overflow-x-auto pb-1 scrollbar-none"
    >
      {confirmed.map((img, index) => (
        <button
          key={img.uploadId ?? img.id}
          type="button"
          onClick={() => onOpen(img)}
          aria-label={t("Open photo {count}", { count: index + 1 })}
          className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border-2 border-white shadow-xs transition active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ShotImage image={img} alt="" className="h-full w-full object-cover" />
        </button>
      ))}
      {pendingShots.map((shot) => (
        <div
          key={shot.id}
          className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border-2 border-white/70 shadow-xs transition duration-300 ease-out starting:opacity-0 motion-safe:starting:scale-75"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={shot.previewUrl}
            alt=""
            className="h-full w-full object-cover"
          />
          <span className="absolute bottom-0.5 right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60">
            <Loader2 className="h-3 w-3 animate-spin text-white" />
          </span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Capture Screen (viewport-fitted, no scroll)                        */
/* ------------------------------------------------------------------ */

function CaptureScreen({
  collection,
  items,
  currentItemId,
  currentUploadId,
  pendingShots,
  uploadError,
  stats,
  existingDrafts,
  existingDraftsLoading,
  onCapture,
  onLoadMoreDrafts,
  existingDraftsHasMore,
  onExit,
  onReview,
  onDeletePhoto,
  onError,
}: {
  collection: CollectionResponse;
  items: CapturedItem[];
  currentItemId: number | null;
  currentUploadId: string | null;
  pendingShots: PendingShot[];
  uploadError: string | null;
  stats: { items: number; images: number };
  existingDrafts: ItemResponse[];
  existingDraftsLoading: boolean;
  existingDraftsHasMore: boolean;
  onLoadMoreDrafts: () => void;
  onCapture: (file: File, mode: "new" | "same", thumbnail?: Blob) => void;
  onExit: () => void;
  onReview: () => void;
  onDeletePhoto: (image: CapturedImage) => Promise<void>;
  onError: (message: string) => void;
}) {
  const { t, tc } = useI18n();
  const cameraRef = React.useRef<HTMLInputElement>(null);
  const pendingModeRef = React.useRef<"new" | "same">("new");
  // A shot still in flight already counts: "Same Item" queues behind it.
  const hasCurrentItem =
    currentItemId !== null || currentUploadId !== null;
  const uploading = pendingShots.length > 0;
  useImmersiveShell(true);

  const [canUseLive] = React.useState(supportsLiveCamera);
  const [live, setLive] = React.useState(
    () => canUseLive && storageGet(CAMERA_KEY) !== "app"
  );
  const camera = useCamera(live);
  const chooseCamera = (choice: "live" | "app") => {
    storageSet(CAMERA_KEY, choice);
    setLive(choice === "live");
  };
  // Permission refused or no camera: carry on with the phone's camera app.
  React.useEffect(() => {
    if (camera.status === "unavailable") setLive(false);
  }, [camera.status]);

  const [openPhoto, setOpenPhoto] = React.useState<CapturedImage | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const deletePhoto = async () => {
    if (!openPhoto) return;
    setDeleting(true);
    await onDeletePhoto(openPhoto);
    setDeleting(false);
    setOpenPhoto(null);
  };
  const strip = (
    <ThumbnailStrip
      items={items}
      currentItemId={currentItemId}
      pendingShots={pendingShots}
      onOpen={setOpenPhoto}
    />
  );
  const lightbox = (
    <Lightbox
      open={openPhoto !== null}
      src={openPhoto ? imageApi.url(openPhoto.imageId, "large") : null}
      onClose={() => setOpenPhoto(null)}
      action={
        <button
          type="button"
          disabled={deleting}
          onClick={() => void deletePhoto()}
          className="flex h-10 items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 text-sm font-medium text-white transition hover:bg-white/20 disabled:opacity-50"
        >
          {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          {t("Delete photo")}
        </button>
      }
    />
  );

  const triggerCapture = (mode: "new" | "same") => {
    pendingModeRef.current = mode;
    cameraRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onCapture(file, pendingModeRef.current);
    }
    e.target.value = "";
  };

  if (live) {
    return (
      <>
        <CameraView
          camera={camera}
          title={collection.name}
          summary={`${tc(stats.items, "{count} item", "{count} items")} · ${tc(stats.images, "{count} photo", "{count} photos")}`}
          strip={strip}
          error={uploadError}
          hasCurrentItem={hasCurrentItem}
          canReview={stats.items > 0 && !uploading}
          onShot={(shot: CameraShot, mode) => onCapture(shot.file, mode, shot.thumbnail)}
          onError={onError}
          onExit={onExit}
          onReview={onReview}
          onUseCameraApp={() => chooseCamera("app")}
        />
        {lightbox}
      </>
    );
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      {lightbox}
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col">
      {/* Hidden camera input */}
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Header bar */}
      <div className="flex min-h-13 items-center gap-3 px-4 pb-2 pt-[max(env(safe-area-inset-top),0.75rem)]">
        <button
          type="button"
          className="-ml-2 flex h-10 shrink-0 items-center gap-2 rounded-full px-2 text-sm text-muted-strong transition hover:text-foreground"
          onClick={onExit}
        >
          <ArrowLeft className="h-4 w-4" />
          {t("Exit")}
        </button>
        <p className="min-w-0 flex-1 truncate text-right text-xs uppercase tracking-[0.2em] text-brand">
          {collection.name}
        </p>
        <UploadQueueButton />
      </div>

      {/* Stats bar */}
      <div className="flex items-center justify-center gap-6 py-2">
        <div className="min-w-16 text-center">
          <p className="font-display text-2xl leading-tight text-foreground">{stats.items}</p>
          <p className="text-xs text-muted-foreground">
            {stats.items === 1 ? t("item") : t("items")}
          </p>
        </div>
        <div className="h-8 w-px bg-border" />
        <div className="min-w-16 text-center">
          <p className="font-display text-2xl leading-tight text-foreground">{stats.images}</p>
          <p className="text-xs text-muted-foreground">
            {stats.images === 1 ? t("photo") : t("photos")}
          </p>
        </div>
      </div>

      {/* Thumbnail strip */}
      <div className="min-h-15 px-4 pt-2">
        {strip}
      </div>

      {/* Existing drafts */}
      {existingDraftsLoading ? (
        <div className="flex items-center justify-center px-4 py-2">
          <Loader2 className="h-4 w-4 animate-spin text-muted-subtle" />
        </div>
      ) : existingDrafts.length > 0 ? (
        <div className="px-4 pt-2">
          <p className="mb-2 text-xs uppercase tracking-[0.2em] text-muted-subtle">
            {t("Existing drafts")}
          </p>
          {/* The right edge fades out as a cue that the strip scrolls; the end
              padding lets the last draft scroll clear of the fade. */}
          <div className="flex gap-2 overflow-x-auto pb-1 pr-12 mask-r-from-85% scrollbar-none">
            {existingDrafts.map((draft) => (
              <Link
                key={draft.id}
                href={`/collections/${collection.id}/items/${draft.id}`}
                className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted shadow-xs"
              >
                {draft.primary_image_id ? (
                  <AuthenticatedImage
                    src={imageApi.url(draft.primary_image_id, "thumb")}
                    alt={draft.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Camera className="h-5 w-5 text-muted-subtle" />
                )}
                {(draft.image_count ?? 0) > 1 ? (
                  <span className="absolute bottom-0.5 right-0.5 rounded-full bg-panel/70 px-1 py-px text-[10px] font-medium text-white">
                    {draft.image_count}
                  </span>
                ) : null}
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {existingDraftsHasMore && <Button className="mx-4 mt-2" variant="outline" disabled={existingDraftsLoading} onClick={onLoadMoreDrafts}>{t("Load more drafts")}</Button>}

      {/* Spacer / center area */}
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-muted text-muted-subtle">
          <Camera className="h-10 w-10" />
        </div>
        {uploading ? (
          <p className="flex items-center gap-2 text-sm text-muted-strong">
            <Loader2 className="h-4 w-4 animate-spin text-brand" />
            {tc(pendingShots.length, "{count} photo uploading", "{count} photos uploading")}
          </p>
        ) : (
          <p className="max-w-xs text-center text-sm text-muted-foreground">
            {hasCurrentItem
              ? t("Add another photo to the current item, or start a new one.")
              : t("Take a photo to create your first draft item.")}
          </p>
        )}

        {uploadError ? (
          <Alert className="rounded-xl px-4 py-2">
            {t(uploadError)}
          </Alert>
        ) : null}

        {canUseLive ? (
          <Button variant="ghost" size="sm" onClick={() => chooseCamera("live")}>
            <Video className="h-4 w-4" />
            {t("Use live camera")}
          </Button>
        ) : null}
      </div>

      {/* Bottom action buttons — always visible */}
      <div className="space-y-3 px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-2">
        <div className="flex gap-3">
          <Button
            className="h-auto min-w-0 flex-1 flex-col gap-1 rounded-2xl px-3 py-4 text-base"
            onClick={() => triggerCapture("new")}
          >
            <Plus className="h-5 w-5" />
            {t("New Item")}
          </Button>
          {hasCurrentItem ? (
            <Button
              variant="secondary"
              className="h-auto min-w-0 flex-1 flex-col gap-1 rounded-2xl border border-border px-3 py-4 text-base"
              onClick={() => triggerCapture("same")}
            >
              <ImagePlus className="h-5 w-5" />
              {t("Same Item")}
            </Button>
          ) : null}
        </div>

        {stats.items > 0 ? (
          <Button
            variant="outline"
            className="h-12 w-full gap-2 rounded-2xl"
            onClick={onReview}
            disabled={uploading}
          >
            <Check className="h-4 w-4" />
            {t("Done — Review drafts")}
          </Button>
        ) : null}
      </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Review Screen                                                      */
/* ------------------------------------------------------------------ */

function ReviewScreen({
  collection,
  items,
  stats,
  onBack,
  onFinish,
}: {
  collection: CollectionResponse;
  items: CapturedItem[];
  stats: { items: number; images: number };
  onBack: () => void;
  onFinish: () => void;
}) {
  const { t } = useI18n();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <button
          type="button"
          className="flex items-center gap-2 text-sm text-muted-strong transition hover:text-foreground"
          onClick={onBack}
        >
          <ArrowLeft className="h-4 w-4" />
          {t("Back to capture")}
        </button>
      </div>

      <div className="text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-success-muted text-success">
          <Check className="h-7 w-7" />
        </div>
        <SectionHeading className="mt-3">
          {t("Capture complete")}
        </SectionHeading>
        <p className="mt-1 text-sm text-muted-strong">
          {t("{items} items with {images} photos in {collection}", {
            items: stats.items,
            images: stats.images,
            collection: collection.name,
          })}
        </p>
      </div>

      {/* Items grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {items.map((item) => (
          <Link
            key={item.itemId}
            href={`/collections/${collection.id}/items/${item.itemId}`}
            className="group overflow-hidden rounded-2xl border border-border bg-card shadow-xs transition hover:border-brand-border hover:shadow-md"
          >
            {item.images[0] ? (
              <div className="aspect-square overflow-hidden bg-muted">
                <ShotImage
                  image={item.images[0]}
                  alt={item.name}
                  className="h-full w-full object-cover transition group-hover:scale-105"
                />
              </div>
            ) : (
              <div className="flex aspect-square items-center justify-center bg-muted text-muted-subtle">
                <Camera className="h-8 w-8" />
              </div>
            )}
            <div className="p-3">
              <p className="truncate text-sm font-medium text-foreground">
                {item.name}
              </p>
              <p className="text-xs text-muted-foreground">
                {item.images.length}{" "}
                {item.images.length === 1 ? t("photo") : t("photos")}
              </p>
            </div>
          </Link>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button
          className="flex-1 gap-2 rounded-2xl py-5"
          onClick={onFinish}
        >
          {t("Go to collection")}
        </Button>
        <Button
          variant="outline"
          className="flex-1 gap-2 rounded-2xl py-5"
          onClick={onBack}
        >
          <Camera className="h-4 w-4" />
          {t("Capture more")}
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main Page                                                          */
/* ------------------------------------------------------------------ */

function SpeedCapture() {
  const router = useRouter();
  const requestedId = Number(useSearchParams().get("collection"));
  const { t } = useI18n();

  const [state, setState] = React.useState<CaptureState>({
    status: "pick-collection",
    collections: [],
    collectionsLoading: true,
    collectionsError: null,
    selectedCollection: null,
    items: [],
    currentItemId: null,
    currentUploadId: null,
    pendingShots: [],
    uploadError: null,
    uploadErrorId: null,
    stats: { items: 0, images: 0 },
    existingDrafts: [],
    existingDraftsLoading: false,
    existingDraftsHasMore: false,
  });

  // Photos upload one after another so the capture screen never has to wait,
  // and so each shot knows which item the previous one created.
  const captureGroupRef = React.useRef<{ uploadId: string; itemId?: number } | null>(null);
  const sessionRef = React.useRef(0);
  const previewUrlsRef = React.useRef(new Set<string>());
  const thumbnailsRef = React.useRef(new Map<string, string>());
  React.useEffect(() => {
    const urls = previewUrlsRef.current;
    const thumbnails = thumbnailsRef.current;
    return () => { urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); thumbnails.clear(); };
  }, []);

  React.useEffect(() => {
    const completed = (event: Event) => {
      const result = (event as CustomEvent<UploadResult>).detail;
      const group = captureGroupRef.current;
      if (group && group.uploadId === result.upload_id) group.itemId = result.item_id;
      setState(current => {
        if (result.mode === "item" || current.selectedCollection?.id !== result.collection_id) return current;
        if (current.items.some(item => item.images.some(image => image.imageId === result.image_id))) return current;
        const exists = current.items.some(item => item.itemId === result.item_id);
        const image = {
          id: String(result.image_id), imageId: result.image_id,
          uploadId: result.upload_id, previewUrl: thumbnailsRef.current.get(result.upload_id ?? "")
        };
        const items = exists
          ? current.items.map(item => item.itemId === result.item_id ? { ...item, images: [...item.images, image] } : item)
          : [...current.items, { itemId: result.item_id, name: result.item_name, images: [image] }];
        return { ...current, items,
          currentItemId: !group || group.itemId === result.item_id ? result.item_id : current.currentItemId,
          uploadError: current.uploadErrorId === result.upload_id ? null : current.uploadError,
          uploadErrorId: current.uploadErrorId === result.upload_id ? null : current.uploadErrorId,
          existingDrafts: current.existingDrafts.filter(item => item.id !== result.item_id),
          stats: { items: items.length, images: current.stats.images + 1 } };
      });
    };
    window.addEventListener("photo-uploaded", completed);
    return () => window.removeEventListener("photo-uploaded", completed);
  }, []);

  const collectionsQuery = useQuery({
    queryKey: queryKeys.collections.list(),
    queryFn: ({ signal }) => collectionApi.list({ signal }),
    // Every upload marks the list as outdated. Fetching it again after each
    // photo would only slow the next upload down; the picker fetches it.
    enabled: state.status === "pick-collection"
  });

  const { refetch: refetchCollections } = collectionsQuery;
  const loadCollections = React.useCallback(() => {
    void refetchCollections();
  }, [refetchCollections]);

  // Mirror the shared collections cache into the capture session state.
  const collectionsData = collectionsQuery.data;
  const collectionsPending = collectionsQuery.isPending;
  const collectionsError = collectionsQuery.error;
  React.useEffect(() => {
    setState((s) => ({
      ...s,
      collections: collectionsData ?? s.collections,
      collectionsLoading: collectionsPending,
      collectionsError: collectionsError
        ? isApiError(collectionsError)
          ? collectionsError.detail
          : "Failed to load collections"
        : null
    }));
  }, [collectionsData, collectionsPending, collectionsError]);

  const handleSelectCollection = async (c: CollectionResponse) => {
    // A new session must not append to the previous collection's item.
    captureGroupRef.current = null;
    sessionRef.current += 1;
    setState((s) => ({
      ...s,
      status: "capturing",
      selectedCollection: c,
      items: [],
      currentItemId: null,
      currentUploadId: null,
      pendingShots: [],
      uploadError: null,
      uploadErrorId: null,
      stats: { items: 0, images: 0 },
      existingDrafts: [],
      existingDraftsLoading: true,
      existingDraftsHasMore: false,
    }));
    try {
      const drafts = await itemApi.list(c.id, {
        draftsOnly: true,
        limit: 100,
        sort: "-created_at",
      });
      const draftItems = drafts;
      setState((s) => s.selectedCollection?.id !== c.id ? s : ({
        ...s, existingDrafts: draftItems,
        existingDraftsLoading: false, existingDraftsHasMore: drafts.length === 100,
      }));
    } catch {
      setState((s) => ({ ...s, existingDraftsLoading: false }));
    }
  };

  // "Capture" on a collection page skips the question which collection.
  const requested = collectionsData?.find((entry) => entry.id === requestedId);
  const openedRequestRef = React.useRef(false);
  const selectRequested = React.useEffectEvent(() => {
    if (!requested || openedRequestRef.current) return;
    openedRequestRef.current = true;
    void handleSelectCollection(requested);
  });
  React.useEffect(() => { selectRequested(); }, [requested]);

  const loadMoreDrafts = async () => {
    const collection = state.selectedCollection;
    if (!collection || state.existingDraftsLoading) return;
    setState(s => ({ ...s, existingDraftsLoading: true }));
    try {
      const drafts = await itemApi.list(collection.id, { draftsOnly: true, limit: 100, offset: state.existingDrafts.length, sort: "-created_at" });
      setState(s => s.selectedCollection?.id !== collection.id ? s : ({ ...s,
        existingDrafts: [...s.existingDrafts, ...drafts], existingDraftsLoading: false,
        existingDraftsHasMore: drafts.length === 100 }));
    } catch {
      setState(s => ({ ...s, existingDraftsLoading: false, uploadErrorId: null, uploadError: "Could not load drafts. Please retry." }));
    }
  };

  const handleCapture = (file: File, mode: "new" | "same", thumbnail?: Blob) => {
    const collection = state.selectedCollection;
    if (!collection) return;

    const shot: PendingShot = {
      id: createUuid(),
      previewUrl: URL.createObjectURL(thumbnail ?? file),
      mode
    };
    setState((s) => ({
      ...s,
      pendingShots: [...s.pendingShots, shot],
      uploadError: null,
      uploadErrorId: null
    }));

    const session = sessionRef.current;
    const parentUploadId = mode === "same" ? captureGroupRef.current?.uploadId : undefined;
    const parentItemId = mode === "same"
      ? (captureGroupRef.current ? captureGroupRef.current.itemId ?? null : state.currentItemId)
      : null;
    const isNew = mode === "new" || (!parentUploadId && parentItemId === null);
    if (isNew) {
      captureGroupRef.current = { uploadId: shot.id };
      setState(s => ({ ...s, currentItemId: null, currentUploadId: shot.id }));
    }
    previewUrlsRef.current.add(shot.previewUrl);
    // Small enough to keep, so the strip never downloads what was just taken.
    if (thumbnail) thumbnailsRef.current.set(shot.id, shot.previewUrl);

    // Only disk writes wait for one another. Every selected file is durable
    // before waiting for preceding network requests, including its parent link.
    const queued = enqueuePhoto(
      isNew
        ? { mode: "capture-new", collection_id: collection.id }
        : { mode: "capture-add", collection_id: collection.id,
            ...(parentItemId === null ? {} : { item_id: parentItemId }) },
      file, { id: shot.id, parentUploadId, prepared: Boolean(thumbnail) }
    );
    void queued
      .then(scheduleUpload)
      .catch((error: unknown) => {
        if (sessionRef.current !== session) return;
        setState((s) => ({
          ...s,
          uploadErrorId: shot.id,
          uploadError: isApiError(error)
            ? error.detail
            : error instanceof Error
              ? error.message
              : "Failed to upload image"
        }));
      })
      .finally(() => {
        if (!thumbnail) {
          URL.revokeObjectURL(shot.previewUrl);
          previewUrlsRef.current.delete(shot.previewUrl);
        }
        if (sessionRef.current !== session) return;
        setState((s) => ({
          ...s,
          pendingShots: s.pendingShots.filter((pending) => pending.id !== shot.id)
        }));
      });
  };

  const handleDeletePhoto = async (image: CapturedImage) => {
    const collection = state.selectedCollection;
    const item = state.items.find(entry => entry.images.some(photo => photo.id === image.id));
    if (!collection || !item) return;
    const isLast = item.images.length === 1;
    try {
      if (isLast && item.itemId === state.currentItemId && state.pendingShots.length > 0) {
        throw new Error("Wait until the other photos are uploaded.");
      }
      // A draft exists only for its photos, so it goes with the last one.
      if (isLast) await itemApi.delete(collection.id, item.itemId);
      else await imageApi.delete(item.itemId, image.imageId);
    } catch (error) {
      const message = isApiError(error) ? error.detail : (error as Error).message;
      setState(s => ({ ...s, uploadErrorId: null, uploadError: message }));
      return;
    }
    if (isLast && captureGroupRef.current?.itemId === item.itemId) captureGroupRef.current = null;
    setState(s => {
      const items = s.items
        .map(entry => entry.itemId === item.itemId
          ? { ...entry, images: entry.images.filter(photo => photo.id !== image.id) } : entry)
        .filter(entry => entry.images.length > 0);
      const gone = isLast && s.currentItemId === item.itemId;
      return { ...s, items,
        currentItemId: gone ? null : s.currentItemId,
        currentUploadId: gone ? null : s.currentUploadId,
        stats: { items: items.length, images: Math.max(0, s.stats.images - 1) } };
    });
  };

  const handleExit = () => {
    if (state.items.length > 0) {
      setState((s) => ({ ...s, status: "reviewing" }));
    } else if (requested) {
      router.push(`/collections/${requested.id}`);
    } else {
      setState((s) => ({
        ...s,
        status: "pick-collection",
        selectedCollection: null,
        items: [],
        currentItemId: null,
        currentUploadId: null,
        uploadError: null,
        uploadErrorId: null,
        stats: { items: 0, images: 0 },
        existingDrafts: [],
        existingDraftsLoading: false,
      }));
    }
  };

  const handleReview = () => {
    setState((s) => ({ ...s, status: "reviewing" }));
  };

  const handleBackToCapture = () => {
    setState((s) => ({ ...s, status: "capturing" }));
  };

  const handleFinish = () => {
    if (state.selectedCollection) {
      router.push(
        `/collections/${state.selectedCollection.id}?include_drafts=true`
      );
    } else {
      router.push("/collections");
    }
  };

  if (state.status === "pick-collection") {
    return (
      <CollectionPicker
        collections={state.collections}
        loading={state.collectionsLoading}
        error={state.collectionsError}
        onSelect={handleSelectCollection}
        onRetry={loadCollections}
      />
    );
  }

  if (state.status === "reviewing" && state.selectedCollection) {
    return (
      <ReviewScreen
        collection={state.selectedCollection}
        items={state.items}
        stats={state.stats}
        onBack={handleBackToCapture}
        onFinish={handleFinish}
      />
    );
  }

  if (state.selectedCollection) {
    return (
      <CaptureScreen
        collection={state.selectedCollection}
        items={state.items}
        currentItemId={state.currentItemId}
        currentUploadId={state.currentUploadId}
        pendingShots={state.pendingShots}
        uploadError={state.uploadError}
        stats={state.stats}
        existingDrafts={state.existingDrafts}
        existingDraftsLoading={state.existingDraftsLoading}
        existingDraftsHasMore={state.existingDraftsHasMore}
        onLoadMoreDrafts={() => void loadMoreDrafts()}
        onCapture={handleCapture}
        onExit={handleExit}
        onReview={handleReview}
        onDeletePhoto={handleDeletePhoto}
        onError={(message) => setState(s => ({ ...s, uploadErrorId: null, uploadError: message }))}
      />
    );
  }

  return null;
}

export default function SpeedCapturePage() {
  return (
    <React.Suspense>
      <SpeedCapture />
    </React.Suspense>
  );
}
