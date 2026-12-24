import { IssueMap } from "@/components/map/IssueMap";
import { requireUser } from "@/lib/session";
import { FilterBar } from "../_components/FilterBar";
import { departmentScope, filteredIssues, parseFilters, type SearchParams } from "../_components/queue";

export default async function OfficerMapPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser(["officer", "admin"]);
  const filters = parseFilters(await searchParams);
  const issues = await filteredIssues(user, filters);
  const department = departmentScope(user);

  return (
    <>
      <header className="space-y-1">
        <h1 className="page-title">Issue map</h1>
        <p className="muted">
          {department ? `Issues for the ${department} department` : "Issues from all departments"}.
        </p>
      </header>

      <FilterBar action="/officer/map" filters={filters} />

      <p className="muted">{issues.length === 1 ? "1 issue on the map" : `${issues.length} issues on the map`}</p>
      <IssueMap issues={issues} height={520} />
    </>
  );
}
