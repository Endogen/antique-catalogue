"use client";

import * as React from "react";
import { LayoutGrid, Rows3 } from "lucide-react";

import { useI18n } from "@/components/i18n-provider";
import { storageGet, storageSet } from "@/lib/storage";
import { cn } from "@/lib/utils";

export type ItemLayout = "gallery" | "cards";

const LAYOUT_KEY = "antique_item_layout";

/** How item lists look on this device. Phones start with the denser gallery. */
export function useItemLayout() {
  const [layout, setLayout] = React.useState<ItemLayout>("cards");
  React.useEffect(() => {
    const saved = storageGet(LAYOUT_KEY);
    const small = window.matchMedia?.("(max-width: 39.99rem)").matches;
    setLayout(saved === "gallery" || saved === "cards" ? saved : small ? "gallery" : "cards");
  }, []);
  const choose = React.useCallback((next: ItemLayout) => {
    storageSet(LAYOUT_KEY, next);
    setLayout(next);
  }, []);
  return [layout, choose] as const;
}

export const itemGridClassName = (layout: ItemLayout) =>
  layout === "gallery"
    ? "grid grid-cols-2 gap-3 stagger sm:grid-cols-3 sm:gap-4 xl:grid-cols-4"
    : "grid gap-4 stagger sm:grid-cols-2";

export function ItemLayoutToggle({ layout, onChange }: { layout: ItemLayout; onChange: (layout: ItemLayout) => void }) {
  const { t } = useI18n();
  const options = [
    { value: "gallery" as const, label: t("Gallery view"), Icon: LayoutGrid },
    { value: "cards" as const, label: t("Detail view"), Icon: Rows3 }
  ];
  return (
    <div role="group" aria-label={t("Item layout")} className="relative flex h-10 shrink-0 rounded-full border border-border bg-card/90 p-1 shadow-xs">
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-1 left-1 w-9 rounded-full bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none",
          layout === "cards" && "translate-x-9"
        )}
      />
      {options.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          onClick={() => onChange(value)}
          aria-pressed={layout === value}
          aria-label={label}
          title={label}
          className={cn(
            "relative flex w-9 items-center justify-center rounded-full transition-colors duration-300 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            layout === value ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
