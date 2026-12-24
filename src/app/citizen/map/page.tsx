import { MapExplorer } from "@/components/map/MapExplorer";
import { OPEN_STATUSES, STATUSES } from "@/lib/constants";
import { listIssues } from "@/lib/queries";
import { requireUser } from "@/lib/session";

export default async function CitizenMapPage() {
  await requireUser(["citizen"]);
  // Loaded separately so that many old, closed issues cannot push unresolved ones off the map.
  const unresolved = [...OPEN_STATUSES, "fixed" as const];
  const [active, finished] = await Promise.all([
    listIssues({ statuses: unresolved }, 1000),
    listIssues({ statuses: STATUSES.filter((status) => !unresolved.includes(status)) }, 300),
  ]);
  return (
    <div className="space-y-4">
      <h1 className="page-title">Problems on the map</h1>
      <MapExplorer issues={[...active, ...finished]} />
    </div>
  );
}
