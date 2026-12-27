"use client";

import * as React from "react";
import Image from "next/image";

import { useAuthenticatedImageUrl } from "@/lib/use-authenticated-image";
import { cn } from "@/lib/utils";

/** Start loading this far outside the screen, so photos are ready when scrolled to. */
const LOAD_MARGIN = "400px";

function useNearScreen(ref: React.RefObject<Element | null>) {
  const [near, setNear] = React.useState(false);
  React.useEffect(() => {
    if (near || !ref.current) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: LOAD_MARGIN }
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [near, ref]);
  return near;
}

type AuthenticatedImageProps = {
  src: string;
  alt: string;
  className?: string;
  width?: number;
  height?: number;
};

/**
 * A catalogue photo. It is requested once it comes near the screen, holds its
 * place with a soft pulse and fades in when it arrives.
 */
export function AuthenticatedImage({ src, alt, className, width = 640, height = 640 }: AuthenticatedImageProps) {
  const placeholderRef = React.useRef<HTMLDivElement>(null);
  const near = useNearScreen(placeholderRef);
  const url = useAuthenticatedImageUrl(near ? src : null);
  if (!url) {
    return <div ref={placeholderRef} aria-hidden="true" className={cn("bg-muted motion-safe:animate-pulse", className)} />;
  }
  return (
    // The wrapper-free fade keeps the caller's own transforms and hover effects.
    <Image src={url} alt={alt} width={width} height={height} className={cn("animate-fade", className)} unoptimized />
  );
}
