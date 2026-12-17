import type { FieldOptions } from "@/lib/api";

// The API validates select values case-sensitively. Keep distinct choices intact.
export function normalizeOptions(values: string[]): string[] {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))];
}

export function extractOptions(options?: FieldOptions | null): string[] {
  if (!Array.isArray(options?.options)) return [];
  return normalizeOptions(options.options.filter(value => typeof value === "string"));
}

// Timestamps with offsets describe instants; legacy values without offsets are local wall time.
export function timestampInput(value: string): string {
  const raw = value.trim().replace(" ", "T");
  if (!/(Z|[+-]\d\d:\d\d)$/i.test(raw)) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const pad = (n: number, length = 2) => String(n).padStart(length, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

export function serializeTimestamp(input: string, original: unknown): string {
  if (typeof original === "string" && (input === timestampInput(original) || new Date(input).getTime() === new Date(timestampInput(original)).getTime())) return original;
  const date = new Date(input);
  return Number.isNaN(date.getTime()) ? input : date.toISOString();
}

// Include the selected date's local offset so the API can match both stored
// instants and older wall-clock timestamps that have no timezone.
export function timestampFilter(input: string): string {
  const offset = -new Date(input).getTimezoneOffset();
  if (!Number.isFinite(offset)) return input;
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
  const minutes = String(Math.abs(offset) % 60).padStart(2, "0");
  return `${input}${offset < 0 ? "-" : "+"}${hours}:${minutes}`;
}
