"use client";

import { useState } from "react";
import { IssueList } from "@/components/IssueList";
import { CATEGORIES, CATEGORY_LABELS, OPEN_STATUSES, PRIORITIES, STATUSES, STATUS_LABELS, type Status } from "@/lib/constants";
import { distanceMeters } from "@/lib/geo";
import type { IssueSummary } from "@/lib/queries";
import { geolocate } from "./geolocate";
import { IssueMapClient } from "./IssueMapClient";
import type { LatLng } from "./shared";

// A claimed fix stays unresolved until citizens confirm it.
const UNRESOLVED: Status[] = [...OPEN_STATUSES, "fixed"];
const DISTANCES_KM = [0.5, 1, 2, 5, 10, 25];

/** Filters run in the browser, so the visitor's location is never sent to the server. */
export function MapExplorer({ issues }: { issues: IssueSummary[] }) {
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState("unresolved");
  const [radiusKm, setRadiusKm] = useState(0);
  const [me, setMe] = useState<LatLng | null>(null);
  const [message, setMessage] = useState("");

  async function chooseRadius(km: number) {
    setRadiusKm(km);
    setMessage("");
    if (!km || me) return;
    setMessage("Finding your location…");
    try {
      const here = await geolocate();
      setMe({ lat: here.lat, lng: here.lng });
      setMessage("");
    } catch (error) {
      setRadiusKm(0);
      setMessage((error as Error).message);
    }
  }

  const near = radiusKm && me ? me : null;
  const shown = issues
    .filter(
      (issue) =>
        (!category || issue.category === category) &&
        (!priority || issue.priority === priority) &&
        (status === "all" || (status === "unresolved" ? UNRESOLVED.includes(issue.status) : issue.status === status)) &&
        (!near || distanceMeters(near, issue) <= radiusKm * 1000),
    )
    .sort((a, b) => b.score - a.score);

  return (
    <div className="space-y-4">
      <div className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label>
          <span className="label">Category</span>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Priority (severity)</span>
          <select className="input capitalize" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Status</span>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="unresolved">Unresolved</option>
            <option value="all">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{STATUS_LABELS[s]}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Distance from me</span>
          <select className="input" value={radiusKm} onChange={(e) => chooseRadius(Number(e.target.value))}>
            <option value={0}>Any distance</option>
            {DISTANCES_KM.map((km) => (
              <option key={km} value={km}>Within {km} km</option>
            ))}
          </select>
        </label>
      </div>
      {message && <p role="status" className="muted">{message}</p>}
      <IssueMapClient pins={shown} height={460} me={near ?? undefined} radiusKm={radiusKm || undefined} />
      <p className="muted">{shown.length} {shown.length === 1 ? "issue" : "issues"} shown</p>
      <IssueList issues={shown} empty="No issues match these filters." />
    </div>
  );
}
