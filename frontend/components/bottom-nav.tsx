"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Camera, Folder, LayoutGrid, Menu, Search } from "lucide-react";

import { useI18n } from "@/components/i18n-provider";
import { cn } from "@/lib/utils";

const itemClassName =
  "relative flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium transition active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** The main destinations within thumb reach, with taking photos in the middle. */
export function BottomNav({ inert, menuOpen, onMenu }: { inert: boolean; menuOpen: boolean; onMenu: () => void }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const isActive = (path: string) => pathname === path || pathname.startsWith(`${path}/`);

  const links = [
    { href: "/dashboard", label: t("Dashboard"), Icon: LayoutGrid },
    { href: "/collections", label: t("Collections"), Icon: Folder },
    { href: "/speed-capture", label: t("Capture"), Icon: Camera, primary: true },
    { href: "/search", label: t("Search"), Icon: Search }
  ];
  const activeIndex = links.findIndex((link) => !link.primary && isActive(link.href));

  return (
    <nav
      data-bottom-nav
      inert={inert}
      aria-hidden={inert || undefined}
      aria-label={t("Main navigation")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <div className="relative mx-auto flex max-w-lg">
        {/* Slides to the current page. */}
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute left-0 top-0 h-0.5 w-1/5 px-6 transition duration-300 ease-out motion-reduce:transition-none",
            activeIndex < 0 && "opacity-0"
          )}
          style={{ transform: `translateX(${Math.max(0, activeIndex) * 100}%)` }}
        >
          <span className="block h-full rounded-full bg-brand" />
        </span>
        {links.map(({ href, label, Icon, primary }) => {
          const active = isActive(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(itemClassName, active ? "text-brand" : "text-muted-foreground")}
            >
              {primary ? (
                <span className="-mt-6 flex h-13 w-13 items-center justify-center rounded-full bg-brand text-brand-foreground shadow-lg ring-4 ring-background">
                  <Icon className="h-6 w-6" aria-hidden="true" />
                </span>
              ) : (
                <Icon className="h-5 w-5" aria-hidden="true" />
              )}
              <span className={cn("max-w-full truncate px-0.5", primary && "text-foreground")}>{label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          className={cn(itemClassName, "text-muted-foreground")}
          onClick={onMenu}
          aria-expanded={menuOpen}
          aria-label={t("Open menu")}
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
          <span aria-hidden="true">{t("Menu")}</span>
        </button>
      </div>
    </nav>
  );
}
