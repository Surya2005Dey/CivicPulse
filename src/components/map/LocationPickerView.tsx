"use client";

import { divIcon } from "leaflet";
import { useEffect } from "react";
import { MapContainer, Marker, useMap, useMapEvents } from "react-leaflet";
import { BaseTiles } from "./BaseTiles";
import { DEFAULT_CENTER, type LatLng } from "./shared";

// A plain HTML pin, because Leaflet's default image icon breaks under bundlers.
const pinIcon = divIcon({
  className: "",
  html: '<span style="display:block;width:24px;height:24px;box-sizing:border-box;border-radius:9999px;background:#4f46e5;border:4px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.45)"></span>',
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

function Events({ focus, onPick }: { focus: LatLng | null; onPick: (position: LatLng) => void }) {
  const map = useMap();
  useMapEvents({ click: (event) => onPick(event.latlng.wrap()) });
  useEffect(() => {
    if (focus) map.setView(focus, 17, { animate: false });
  }, [map, focus]);
  return null;
}

export default function LocationPickerView({
  position,
  focus,
  onPick,
}: {
  position: LatLng | null;
  focus: LatLng | null;
  onPick: (position: LatLng) => void;
}) {
  return (
    <MapContainer center={position ?? DEFAULT_CENTER} zoom={15} className="h-full w-full">
      <BaseTiles />
      <Events focus={focus} onPick={onPick} />
      {position && (
        <Marker
          position={position}
          icon={pinIcon}
          draggable
          title="Problem location"
          eventHandlers={{ dragend: (event) => onPick(event.target.getLatLng().wrap()) }}
        />
      )}
    </MapContainer>
  );
}
