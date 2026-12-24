import type { IssueSummary } from "@/lib/queries";
import { IssueMapClient } from "./IssueMapClient";

// No "use client" here on purpose: when a server page renders this, only the marker
// fields are sent to the browser, not the rest of the issue (reporter and voter ids).
export function IssueMap({ issues, height = 420 }: { issues: IssueSummary[]; height?: number }) {
  const pins = issues.map(({ id, title, category, priority, status, lat, lng, supporterCount }) => ({
    id,
    title,
    category,
    priority,
    status,
    lat,
    lng,
    supporterCount,
  }));
  return <IssueMapClient pins={pins} height={height} />;
}
