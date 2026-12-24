"use client";

import { useEffect, useState } from "react";

type Position = { lat: number; lng: number; accuracy: number };

/**
 * Hidden lat/lng fields filled from the device. They stay empty if the location
 * is not available, and the form can still be submitted.
 */
export function LocationFields() {
  const [position, setPosition] = useState<Position | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Watching keeps the position current if the worker moves before submitting.
    const watch = navigator.geolocation?.watchPosition(
      ({ coords }) => setPosition({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
      (error) => {
        if (error.code === error.PERMISSION_DENIED) setPosition(null);
        setFailed(true);
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
    return () => {
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
    };
  }, []);

  return (
    <>
      <input type="hidden" name="lat" value={position?.lat ?? ""} />
      <input type="hidden" name="lng" value={position?.lng ?? ""} />
      <p role="status" className="muted">
        {position
          ? `Your location will be attached (accurate to about ${Math.round(position.accuracy)} m).`
          : failed
            ? "Location not available. You can still submit, and it will be recorded as not shared."
            : "Getting your location… You can submit without it."}
      </p>
    </>
  );
}
