"use client";

import dynamic from "next/dynamic";
import { PRIORITIES } from "@/lib/constants";
import { PRIORITY_COLORS, type LatLng, type MapPin } from "./shared";

// Leaflet reads `window` as soon as it is imported, so it must never run on the server.
const IssueMapView = dynamic(() => import("./IssueMapView"), {
  ssr: false,
  loading: () => <p className="muted p-4">Loading map…</p>,
});

export function IssueMapClient({
  pins,
  height,
  me,
  radiusKm,
}: {
  pins: MapPin[];
  height: number;
  me?: LatLng;
  radiusKm?: number;
}) {
  return (
    <figure className="space-y-1">
      <div style={{ height }} className="relative isolate overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        <IssueMapView pins={pins} me={me} radiusKm={radiusKm} />
      </div>
      <figcaption className="flex flex-wrap gap-3 text-xs text-slate-500">
        <span>Priority:</span>
        {PRIORITIES.map((priority) => (
          <span key={priority} className="flex items-center gap-1 capitalize">
            <span className="size-2.5 rounded-full" style={{ backgroundColor: PRIORITY_COLORS[priority] }} />
            {priority}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
