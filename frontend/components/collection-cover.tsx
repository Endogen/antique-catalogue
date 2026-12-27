"use client";

import Link from "next/link";
import { Folder } from "lucide-react";

import { AuthenticatedImage } from "@/components/authenticated-image";
import { imageApi } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * The picture on a collection's card. The card's own button names the
 * destination, so this larger target stays out of the keyboard and reading order.
 */
export function CollectionCover({
  href,
  imageId,
  className,
  children
}: {
  href: string;
  imageId?: number | null;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("group/cover relative overflow-hidden", className)}>
      <Link href={href} tabIndex={-1} aria-hidden="true" className="block h-full w-full">
        {imageId ? (
          <AuthenticatedImage
            src={imageApi.url(imageId, "medium")}
            alt=""
            className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover/cover:scale-105 motion-reduce:transition-none"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center bg-linear-to-br from-muted via-background to-brand-muted text-brand/60">
            <Folder className="h-7 w-7" />
          </span>
        )}
      </Link>
      {children ? <div className="pointer-events-none absolute left-3 top-3">{children}</div> : null}
    </div>
  );
}
