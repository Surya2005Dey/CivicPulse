import Link from "next/link";
import { IssueList } from "@/components/IssueList";
import { requireUser } from "@/lib/session";
import { FilterBar } from "./_components/FilterBar";
import { departmentScope, filteredIssues, parseFilters, queueCounts, type SearchParams } from "./_components/queue";

export default async function OfficerQueuePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser(["officer", "admin"]);
  const filters = parseFilters(await searchParams);
  const [issues, counts] = await Promise.all([filteredIssues(user, filters), queueCounts(user)]);
  const department = departmentScope(user);

  const tiles = [
    { label: "Needs verification", value: counts.verification, href: "/officer?status=submitted" },
    { label: "Needs assignment", value: counts.assignment, href: "/officer?status=needs_assignment" },
    { label: "Waiting for citizen proof", value: counts.proof, href: "/officer?status=fixed" },
    { label: "Overdue", value: counts.overdue, href: "/officer?overdue=1" },
  ];

  return (
    <>
      <header className="space-y-1">
        <h1 className="page-title">Work queue</h1>
        <p className="muted">
          {department ? `Issues for the ${department} department` : "Issues from all departments"}, highest score first.
        </p>
      </header>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((tile) => (
          <li key={tile.href}>
            <Link href={tile.href} className="card block h-full hover:border-indigo-300">
              <span className="block text-2xl font-semibold">{tile.value}</span>
              <span className="muted">{tile.label}</span>
            </Link>
          </li>
        ))}
      </ul>

      <FilterBar action="/officer" filters={filters} />

      <p className="muted">{issues.length === 1 ? "1 issue" : `${issues.length} issues`}</p>
      <IssueList issues={issues} empty="No issues match these filters." />
    </>
  );
}
