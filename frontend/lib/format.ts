/**
 * Format a metadata number for display. Digit grouping is disabled because
 * metadata numbers are often years or identifiers ("1947", not "1.947"),
 * while the decimal separator stays locale-aware.
 */
export const formatMetadataNumber = (locale: string, value: number): string =>
  new Intl.NumberFormat(locale, { useGrouping: false }).format(value);

/**
 * Format a date-only metadata value ("2024-01-31"). It names a calendar day, not
 * an instant, so the viewer's time zone must not shift it to the day before.
 */
export const formatMetadataDate = (locale: string, value: string): string => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC"
      }).format(parsed);
};
