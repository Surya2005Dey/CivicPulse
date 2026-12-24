"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { geolocate } from "./geolocate";
import type { LatLng } from "./shared";

const LocationPickerView = dynamic(() => import("./LocationPickerView"), {
  ssr: false,
  loading: () => <p className="muted p-4">Loading map…</p>,
});

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** A map with one pin. Writes hidden inputs "lat" and "lng" into the surrounding form. */
export function LocationPicker({ onChange, height = 300 }: { onChange?: (position: LatLng) => void; height?: number }) {
  const [position, setPosition] = useState<LatLng | null>(null);
  const [focus, setFocus] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState("");

  function pick(next: LatLng) {
    const rounded = { lat: round(next.lat), lng: round(next.lng) };
    setPosition(rounded);
    setMessage("");
    onChange?.(rounded);
    return rounded;
  }

  async function useMyLocation() {
    setLocating(true);
    setMessage("");
    try {
      const here = await geolocate();
      setFocus(pick(here));
      setMessage(`Accurate to about ${Math.round(here.accuracy)} m. Drag the pin if it is not quite right.`);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setLocating(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="muted">Click the map or drag the pin to the exact spot.</span>
        <button type="button" className="btn-secondary" onClick={useMyLocation} disabled={locating}>
          {locating ? "Finding you…" : "Use my location"}
        </button>
      </div>
      <div style={{ height }} className="relative isolate overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        <LocationPickerView position={position} focus={focus} onPick={pick} />
      </div>
      <input type="hidden" name="lat" value={position?.lat ?? ""} />
      <input type="hidden" name="lng" value={position?.lng ?? ""} />
      <p role="status" className="muted">
        {message || (position ? `Pin set at ${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}` : "No location set yet.")}
      </p>
    </div>
  );
}
