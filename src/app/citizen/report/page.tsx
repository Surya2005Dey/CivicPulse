import { redirect } from "next/navigation";
import { ReportForm } from "@/components/report/ReportForm";
import { listIssues } from "@/lib/queries";
import { getSessionUser, HOME_BY_ROLE } from "@/lib/session";

export default async function ReportPage() {
  // Open to visitors: they sign in when they submit. Every server action still checks for itself.
  const user = await getSessionUser();
  if (user && user.role !== "citizen") redirect(HOME_BY_ROLE[user.role]);
  const mine = user ? await listIssues({ supporterId: user.id }) : [];
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="page-title">Report a problem</h1>
      <ReportForm signedIn={user !== null} supportedIds={mine.map((issue) => issue.id)} />
    </div>
  );
}
