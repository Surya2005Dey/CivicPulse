"use client";

import dynamic from "next/dynamic";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { geolocate } from "./geolocate";
import type { LatLng } from "./shared";

const LocationPickerView = dynamic(() => import("./LocationPickerView"), {
  ssr: false,
  loading: () => <p className="muted p-4">Loading map…</p>,
});

const round = (n: number) => Math.round(n * 1e6) / 1e6;
const accuracyNote = (meters: number) => `Accurate to about ${Math.round(meters)} m. Drag the pin if it is not quite right.`;

/**
 * A map with one pin. Writes hidden inputs "lat" and "lng" into the surrounding form.
 * With `autoLocate`, it asks for the device's position as soon as it opens.
 */
export function LocationPicker({
  onChange,
  height = 300,
  autoLocate = false,
  initial,
}: {
  onChange?: (position: LatLng) => void;
  height?: number;
  autoLocate?: boolean;
  initial?: LatLng;
}) {
  const [position, setPosition] = useState<LatLng | null>(initial ?? null);
  const [focus, setFocus] = useState<LatLng | null>(initial ?? null);
  const [locating, setLocating] = useState(false);
  const [autoPending, setAutoPending] = useState(autoLocate);
  const [message, setMessage] = useState("");
  // How many times the person has placed the pin. A slow location answer must not move it afterwards.
  const placed = useRef(0);

  function pick(next: LatLng) {
    const rounded = { lat: round(next.lat), lng: round(next.lng) };
    setPosition(rounded);
    setMessage("");
    onChange?.(rounded);
    return rounded;
  }

  function pickByHand(next: LatLng) {
    placed.current += 1;
    pick(next);
  }

  async function useMyLocation() {
    const before = placed.current;
    setLocating(true);
    setMessage("");
    try {
      const here = await geolocate();
      if (placed.current !== before) return;
      placed.current += 1;
      setFocus(pick(here));
      setMessage(accuracyNote(here.accuracy));
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setLocating(false);
    }
  }

  const autoFound = useEffectEvent((here: LatLng & { accuracy: number }) => {
    setAutoPending(false);
    if (placed.current > 0) return;
    setFocus(pick(here));
    setMessage(accuracyNote(here.accuracy));
  });

  const autoFailed = useEffectEvent(() => {
    setAutoPending(false);
    if (placed.current === 0) setMessage("We could not get your location automatically. That is fine: click the map where the problem is.");
  });

  useEffect(() => {
    if (!autoLocate) return;
    let cancelled = false;
    geolocate().then(
      (here) => {
        if (!cancelled) autoFound(here);
      },
      () => {
        if (!cancelled) autoFailed();
      },
    );
    return () => {
      cancelled = true;
    };
  }, [autoLocate]);

  const status = position
    ? `Pin set at ${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`
    : autoPending
      ? "Finding your location… You can also click the map to set the pin yourself."
      : "No location set yet.";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="muted">Click the map or drag the pin to the exact spot.</span>
        <button type="button" className="btn-secondary" onClick={useMyLocation} disabled={locating}>
          {locating ? "Finding you…" : "Use my location"}
        </button>
      </div>
      <div style={{ height }} className="relative isolate overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        <LocationPickerView position={position} focus={focus} onPick={pickByHand} />
      </div>
      <input type="hidden" name="lat" value={position?.lat ?? ""} />
      <input type="hidden" name="lng" value={position?.lng ?? ""} />
      <p role="status" className="muted">{message || status}</p>
    </div>
  );
}
