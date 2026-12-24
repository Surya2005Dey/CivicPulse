"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Circle, CircleMarker, MapContainer, Popup, Tooltip, useMap } from "react-leaflet";
import { CATEGORY_LABELS, STATUS_LABELS } from "@/lib/constants";
import { BaseTiles } from "./BaseTiles";
import { DEFAULT_CENTER, PRIORITY_COLORS, type LatLng, type MapPin } from "./shared";

/** Moves the view when the set of points changes, but not on every data refresh. */
function FitToPoints({ points }: { points: string }) {
  const map = useMap();
  useEffect(() => {
    const list = JSON.parse(points) as [number, number][];
    if (list.length === 1) map.setView(list[0], 16, { animate: false });
    else if (list.length > 1) map.fitBounds(list, { padding: [30, 30], maxZoom: 16, animate: false });
  }, [map, points]);
  return null;
}

export default function IssueMapView({ pins, me, radiusKm }: { pins: MapPin[]; me?: LatLng; radiusKm?: number }) {
  const points: [number, number][] = pins.map((pin) => [pin.lat, pin.lng]);
  if (me) points.push([me.lat, me.lng]);

  return (
    <MapContainer center={points[0] ?? [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng]} zoom={15} scrollWheelZoom={false} className="h-full w-full">
      <BaseTiles />
      <FitToPoints points={JSON.stringify(points)} />
      {me && radiusKm && <Circle center={me} radius={radiusKm * 1000} pathOptions={{ color: "#4f46e5", weight: 1, fillOpacity: 0.05 }} />}
      {me && (
        <CircleMarker center={me} radius={6} pathOptions={{ color: "#fff", weight: 3, fillColor: "#4f46e5", fillOpacity: 1 }}>
          <Tooltip>You are here</Tooltip>
        </CircleMarker>
      )}
      {pins.map((pin) => (
        <CircleMarker
          key={pin.id}
          center={[pin.lat, pin.lng]}
          radius={10}
          pathOptions={{ color: "#fff", weight: 2, fillColor: PRIORITY_COLORS[pin.priority], fillOpacity: 0.9 }}
        >
          <Popup>
            <strong>{pin.title}</strong>
            <br />
            {CATEGORY_LABELS[pin.category]} · <span className="capitalize">{pin.priority}</span> priority
            <br />
            {STATUS_LABELS[pin.status]} · {pin.supporterCount} affected
            <br />
            <Link href={`/issues/${pin.id}`}>View issue</Link>
          </Popup>
        </CircleMarker>
      ))}
    </MapContainer>
  );
}
