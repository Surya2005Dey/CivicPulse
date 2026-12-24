import type { LatLng } from "./shared";

/** Asks the browser where the device is. Rejects with a message that can be shown to the user. */
export function geolocate(): Promise<LatLng & { accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser cannot share a location."));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? "Location permission was denied. Allow it in your browser settings."
              : "Could not find your location. Please try again.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  });
}
