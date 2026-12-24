// Map values that are safe to import anywhere (no Leaflet here, it needs a browser).
import type { Priority } from "@/lib/constants";
import type { IssueSummary } from "@/lib/queries";

export type LatLng = { lat: number; lng: number };

/** Only what a marker needs, so user ids never reach the browser through a map. */
export type MapPin = Pick<IssueSummary, "id" | "title" | "category" | "priority" | "status" | "lat" | "lng" | "supporterCount">;

/** Where the map starts when there is nothing to show yet (the demo data's area). */
export const DEFAULT_CENTER: LatLng = { lat: 22.5726, lng: 88.3639 };

export const PRIORITY_COLORS: Record<Priority, string> = {
  low: "#64748b",
  medium: "#0284c7",
  high: "#d97706",
  urgent: "#e11d48",
};
