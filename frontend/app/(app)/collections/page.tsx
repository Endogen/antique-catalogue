"use client";

import { CollectionArchive } from "@/components/collection-archive";

import * as React from "react";
import Link from "next/link";
import {
  CalendarDays,
  Folder,
  Globe2,
  Lock,
  Plus,
  RefreshCcw,
  Star,
  Sparkles
} from "lucide-react";

import { useQuery } from "@tanstack/react-query";

import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { collectionApi, type CollectionResponse } from "@/lib/api";
import { CollectionCover } from "@/components/collection-cover";
import { CardSkeletons } from "@/components/ui/skeleton";
import { queryKeys } from "@/lib/query-keys";
import { toLoadState } from "@/lib/query-state";
import { Card, EmptyState } from "@/components/ui/card";
import { Eyebrow, SectionHeading } from "@/components/ui/typography";
import { Alert } from "@/components/ui/alert";

const formatDate = (value: string | null | undefined, locale: string) => {
  if (!value) {
    return "—";
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(parsed);
};

export default function CollectionsPage() {
  const { t, tc, locale } = useI18n();
  const query = useQuery({
    queryKey: queryKeys.collections.list(),
    queryFn: ({ signal }) => collectionApi.list({ signal })
  });

  const state = toLoadState<CollectionResponse[]>(
    query,
    "We couldn't load your collections.",
    []
  );
  const { refetch } = query;
  const loadCollections = React.useCallback(() => {
    void refetch();
  }, [refetch]);

  const totalCount = state.data.length;
  const publicCount = state.data.filter((collection) => collection.is_public)
    .length;
  const privateCount = totalCount - publicCount;
  const totalItems = state.data.reduce(
    (sum, collection) => sum + (collection.item_count ?? 0),
    0
  );

  const getVisibilityMeta = (collection: CollectionResponse) => {
    if (collection.is_public) {
      return {
        label: t("Public"),
        Icon: Globe2,
        className: "border-success-border bg-success-muted text-success"
      };
    }
    return {
      label: t("Private"),
      Icon: Lock,
      className: "border-brand-border bg-brand-muted text-brand"
    };
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <Eyebrow tone="brand" spacing="wide">
            {t("Collections")}
          </Eyebrow>
          <SectionHeading as="h1" size="xl" className="mt-4">
            {t("Curate and organize your archive.")}
          </SectionHeading>
          <p className="mt-3 hidden max-w-2xl text-sm text-muted-strong sm:block">
            {t(
              "Build collections for every category of antique, then capture metadata, imagery, and provenance in one focused workspace."
            )}
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto sm:gap-3">
          <Button className="grow px-3 sm:grow-0 sm:px-4" asChild>
            <Link href="/collections/new">
              <Plus className="h-4 w-4" />
              {t("Create collection")}
            </Link>
          </Button>
          <CollectionArchive className="grow px-3 sm:grow-0 sm:px-4" />
          <Button
            variant="outline"
            className="hidden w-10 px-0 sm:inline-flex"
            onClick={() => loadCollections()}
            aria-label={t("Refresh")}
            title={t("Refresh")}
          >
            <RefreshCcw className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-2 sm:gap-4 md:grid-cols-4">
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card/80 px-4 py-3 shadow-xs sm:block sm:p-5">
          <Eyebrow tone="subtle" className="tracking-wide sm:tracking-[0.3em]">
            {t("Total items")}
          </Eyebrow>
          <p className="text-xl font-semibold tabular-nums text-foreground sm:mt-4 sm:text-3xl">
            {totalItems}
          </p>
          <p className="mt-2 hidden text-sm text-muted-foreground sm:block">
            {t("Catalogued across your collections.")}
          </p>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card/80 px-4 py-3 shadow-xs sm:block sm:p-5">
          <Eyebrow tone="subtle" className="tracking-wide sm:tracking-[0.3em]">
            {t("Total collections")}
          </Eyebrow>
          <p className="text-xl font-semibold tabular-nums text-foreground sm:mt-4 sm:text-3xl">
            {totalCount}
          </p>
          <p className="mt-2 hidden text-sm text-muted-foreground sm:block">
            {t("All archives in your studio.")}
          </p>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card/80 px-4 py-3 shadow-xs sm:block sm:p-5">
          <Eyebrow tone="subtle" className="tracking-wide sm:tracking-[0.3em]">
            {t("Public collections")}
          </Eyebrow>
          <p className="text-xl font-semibold tabular-nums text-foreground sm:mt-4 sm:text-3xl">
            {publicCount}
          </p>
          <p className="mt-2 hidden text-sm text-muted-foreground sm:block">
            {t("Visible in the public directory.")}
          </p>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card/80 px-4 py-3 shadow-xs sm:block sm:p-5">
          <Eyebrow tone="subtle" className="tracking-wide sm:tracking-[0.3em]">
            {t("Private collections")}
          </Eyebrow>
          <p className="text-xl font-semibold tabular-nums text-foreground sm:mt-4 sm:text-3xl">
            {privateCount}
          </p>
          <p className="mt-2 hidden text-sm text-muted-foreground sm:block">
            {t("Internal research and drafts.")}
          </p>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Eyebrow>
              {t("Your archive")}
            </Eyebrow>
            <SectionHeading className="mt-3">
              {t("Active collections")}
            </SectionHeading>
          </div>
          <Button variant="ghost" asChild>
            <Link href="/explore">
              <Sparkles className="h-4 w-4" />
              {t("Explore public collections")}
            </Link>
          </Button>
        </div>

        {state.status === "loading" ? (
          <CardSkeletons label={t("Loading your collections...")} className="sm:grid-cols-1 lg:grid-cols-2" />
        ) : state.status === "error" ? (
          <Alert className="rounded-3xl p-6">
            <p className="text-sm font-medium text-destructive">
              {t("We hit a snag loading collections.")}
            </p>
            <p className="mt-2 text-sm text-destructive">
              {t(state.error ?? "Please try again.")}
            </p>
            <div className="mt-4">
              <Button variant="outline" onClick={() => loadCollections()}>
                {t("Try again")}
              </Button>
            </div>
          </Alert>
        ) : state.data.length === 0 ? (
          <Card tone="subtle" padding="lg">
            <div className="flex flex-wrap items-start justify-between gap-6">
              <div>
                <Eyebrow>
                  {t("No collections yet")}
                </Eyebrow>
                <SectionHeading as="h3" className="mt-3">
                  {t("Start by defining your first collection.")}
                </SectionHeading>
                <p className="mt-3 max-w-xl text-sm text-muted-strong">
                  {t(
                    "Create a collection to set up metadata fields, then begin documenting items and images from any device."
                  )}
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Button asChild>
                    <Link href="/collections/new">
                      <Plus className="h-4 w-4" />
                      {t("Create collection")}
                    </Link>
                  </Button>
                  <Button variant="outline" asChild>
                    <Link href="/explore">
                      {t("Browse public catalogues")}
                    </Link>
                  </Button>
                </div>
              </div>
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-muted text-brand">
                <Folder className="h-8 w-8" />
              </div>
            </div>
          </Card>
        ) : (
          <div className="grid gap-4 stagger lg:grid-cols-2">
            {state.data.map((collection) => {
              const meta = getVisibilityMeta(collection);
              const itemCount = collection.item_count ?? 0;
              const itemLabel = itemCount === 1 ? t("item") : t("items");
              return (
                <Card
                  key={collection.id}
                  padding="none"
                  className="flex flex-col overflow-hidden transition duration-300 hover:-translate-y-0.5 hover:shadow-md">
                  <CollectionCover href={`/collections/${collection.id}`} imageId={collection.cover_image_id} className="aspect-[4/3] sm:aspect-[16/10]">
                    <span
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium shadow-xs ${meta.className}`}
                    >
                      <meta.Icon className="h-3.5 w-3.5" />
                      {meta.label}
                    </span>
                  </CollectionCover>
                  <div className="flex flex-1 flex-col p-5 sm:p-6">
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="min-w-0 text-xl font-semibold text-foreground">
                      {collection.name}
                    </h3>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {t("Updated {date}", {
                        date: formatDate(collection.updated_at, locale)
                      })}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-muted-strong">
                    {collection.description ??
                      t(
                        "Add a description to capture the story behind this collection."
                      )}
                  </p>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-4 pt-5">
                    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                      <div className="flex items-center gap-2">
                        <CalendarDays className="h-4 w-4 text-brand" />
                        {t("Created {date}", {
                          date: formatDate(collection.created_at, locale)
                        })}
                      </div>
                      <div className="flex items-center gap-2">
                        <Folder className="h-4 w-4 text-brand" />
                        {itemCount} {itemLabel}
                      </div>
                      <div className="flex items-center gap-2">
                        <Star className="h-4 w-4 text-brand" />
                        {tc(collection.star_count ?? 0, "{count} star", "{count} stars")}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="secondary" asChild>
                        <Link href={`/collections/${collection.id}`}>
                          {t("View collection")}
                        </Link>
                      </Button>
                      <Button size="sm" variant="ghost" asChild>
                        <Link href={`/collections/${collection.id}/settings`}>
                          {t("Collection settings")}
                        </Link>
                      </Button>
                    </div>
                  </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
