import { cn } from "@/lib/utils";

const Block = ({ className }: { className?: string }) => (
  <div className={cn("rounded-xl bg-muted", className)} />
);

/** The outline of a card list while it loads, so the page doesn't jump when it arrives. */
export function CardSkeletons({
  label,
  count = 4,
  image = true,
  className,
  imageClassName = "h-44"
}: {
  label: string;
  count?: number;
  image?: boolean;
  className?: string;
  imageClassName?: string;
}) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className={cn("grid gap-4 motion-safe:animate-pulse sm:grid-cols-2", className)}>
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="rounded-3xl border border-border bg-card/90 p-5">
            {image ? <Block className={cn("mb-5 rounded-2xl", imageClassName)} /> : null}
            <Block className="h-5 w-2/3" />
            <Block className="mt-3 h-3 w-full" />
            <Block className="mt-2 h-3 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}
