"use client";

import Link from "next/link";
import { ArrowUpRight, Image as ImageIcon, Star } from "lucide-react";

import { AuthenticatedImage } from "@/components/authenticated-image";
import type { ItemLayout } from "@/components/item-layout";
import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/ui/typography";

type ItemPreviewMetadataEntry = {
  label: string;
  value: string;
};

type ItemPreviewCardProps = {
  href: string;
  title: string;
  eyebrow: string;
  createdLabel?: string;
  description?: string | null;
  descriptionFallback: string;
  metadata?: ItemPreviewMetadataEntry[];
  metadataFallback: string;
  metadataOverflowLabel?: string;
  imageSrc?: string | null;
  imageAlt?: string;
  imageFallbackLabel: string;
  starCount?: number;
  imageCount?: number;
  imageCountLabel?: string;
  isHighlighted?: boolean;
  highlightClassName?: string;
  onToggleStar?: () => void;
  isStarred?: boolean;
  starDisabled?: boolean;
  openLabel: string;
  className?: string;
  /** "gallery" shows little more than the photo. */
  layout?: ItemLayout;
};

const truncate = (value: string, maxLength: number) =>
  value.length <= maxLength ? value : `${value.slice(0, maxLength)}...`;

export function ItemPreviewCard({
  href,
  title,
  eyebrow,
  createdLabel,
  description,
  descriptionFallback,
  metadata = [],
  metadataFallback,
  metadataOverflowLabel,
  imageSrc,
  imageAlt,
  imageFallbackLabel,
  starCount,
  imageCount,
  imageCountLabel,
  isHighlighted = false,
  highlightClassName,
  onToggleStar,
  isStarred = false,
  starDisabled = false,
  openLabel,
  className,
  layout = "cards"
}: ItemPreviewCardProps) {
  const shortTitle = truncate(title, 70);
  const descriptionText = description?.trim()
    ? truncate(description, 180)
    : descriptionFallback;
  const visibleMetadata = metadata.slice(0, 2);
  const hasOverflowMetadata = metadata.length > visibleMetadata.length;

  if (layout === "gallery") {
    return (
      <article
        className={cn(
          "relative overflow-hidden rounded-2xl border border-border bg-card/90 shadow-xs transition duration-300 hover:-translate-y-0.5 hover:border-muted-subtle hover:shadow-md",
          isHighlighted ? highlightClassName : null,
          className
        )}
      >
        <Link href={href} className="group block focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <div className="relative aspect-square overflow-hidden bg-muted">
            {imageSrc ? (
              <AuthenticatedImage
                src={imageSrc}
                alt={imageAlt ?? title}
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 motion-reduce:transition-none"
              />
            ) : (
              <div className="flex h-full items-center justify-center bg-linear-to-br from-muted via-background to-brand-muted/50">
                <ImageIcon className="h-6 w-6 text-brand" aria-label={imageFallbackLabel} />
              </div>
            )}
            {(imageCount ?? 0) > 1 ? (
              <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white" aria-label={imageCountLabel}>
                <ImageIcon className="h-3 w-3" aria-hidden="true" />
                {imageCount}
              </span>
            ) : null}
          </div>
          <div className="p-3">
            <h3 className="truncate text-sm font-semibold text-foreground">{title}</h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{metadata[0]?.value || eyebrow}</p>
          </div>
        </Link>
        {onToggleStar ? (
          <button
            type="button"
            onClick={onToggleStar}
            disabled={starDisabled}
            aria-pressed={isStarred}
            className="group/button absolute right-1.5 top-1.5 flex h-10 items-center gap-1 rounded-full bg-black/45 px-3 text-xs font-medium tabular-nums text-white backdrop-blur-sm transition hover:bg-black/60 disabled:opacity-60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Star className={cn("h-4 w-4 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-active/button:scale-50 motion-reduce:transition-none", isStarred && "fill-current text-amber-300")} aria-hidden="true" />
            {starCount ?? 0}
          </button>
        ) : null}
      </article>
    );
  }

  return (
    <article
      className={cn(
        "flex h-full flex-col rounded-3xl border border-border bg-card/90 p-5 shadow-xs transition duration-300 hover:-translate-y-0.5 hover:border-muted-subtle hover:shadow-md",
        isHighlighted ? highlightClassName : null,
        className
      )}
    >
      <Link href={href} className="group flex flex-1 flex-col">
        <div className="h-44 overflow-hidden rounded-2xl border border-border bg-background">
          {imageSrc ? (
            <AuthenticatedImage
              src={imageSrc}
              alt={imageAlt ?? title}
              width={640}
              height={352}
              className="block h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 motion-reduce:transition-none"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 bg-linear-to-br from-muted via-background to-brand-muted/50 text-muted-foreground">
              <ImageIcon className="h-5 w-5 text-brand" />
              <Eyebrow className="tracking-[0.2em]">{imageFallbackLabel}</Eyebrow>
            </div>
          )}
        </div>

        <p className="mt-4 text-[10px] font-medium uppercase tracking-eyebrow text-muted-subtle">
          {eyebrow}
        </p>
        <h3 className="mt-2 min-h-13 text-lg font-semibold leading-snug text-foreground">
          {shortTitle}
        </h3>
        <p className="mt-1 min-h-5 text-xs text-muted-foreground">
          {createdLabel ?? "\u00a0"}
        </p>

        <p className="mt-3 min-h-14 text-sm text-muted-strong">{descriptionText}</p>

        <div className="mt-4 h-24 rounded-2xl border border-border bg-background px-3 py-3 text-xs text-muted-strong">
          {visibleMetadata.length === 0 ? (
            <p className="text-muted-foreground">{metadataFallback}</p>
          ) : (
            <div className="space-y-2">
              {visibleMetadata.map((entry) => (
                <div
                  key={`${entry.label}-${entry.value}`}
                  className="flex items-center justify-between gap-3"
                >
                  <span className="font-medium text-muted-strong">
                    {truncate(entry.label, 24)}
                  </span>
                  <span className="text-right text-muted-foreground">
                    {truncate(entry.value, 28)}
                  </span>
                </div>
              ))}
              {hasOverflowMetadata ? (
                <p className="text-[11px] text-muted-subtle">
                  {metadataOverflowLabel ?? `+${metadata.length - visibleMetadata.length} more`}
                </p>
              ) : null}
            </div>
          )}
        </div>
      </Link>

      <div className="mt-4 flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {typeof starCount === "number"
            ? onToggleStar ? (
                <button
                  type="button"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-strong transition",
                    "hover:border-brand-border hover:text-brand",
                    starDisabled ? "cursor-not-allowed opacity-60" : null
                  )}
                  onClick={onToggleStar}
                  disabled={starDisabled}
                >
                  <Star className={cn("h-3.5 w-3.5", isStarred ? "fill-current text-brand" : "text-brand")} />
                  {starCount}
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-strong">
                  <Star className="h-3.5 w-3.5 text-brand" />
                  {starCount}
                </span>
              )
            : null}

          {typeof imageCount === "number" ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-strong">
              <ImageIcon className="h-3.5 w-3.5 text-brand" />
              {typeof imageCountLabel === "string" && imageCountLabel.trim()
                ? imageCountLabel
                : imageCount}
            </span>
          ) : null}
        </div>

        <Link
          href={href}
          className="inline-flex items-center gap-1 text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground transition hover:text-foreground"
        >
          {openLabel}
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </article>
  );
}
