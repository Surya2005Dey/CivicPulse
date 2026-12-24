import { ReportForm } from "@/components/report/ReportForm";
import { listIssues } from "@/lib/queries";
import { requireUser } from "@/lib/session";

export default async function ReportPage() {
  const user = await requireUser(["citizen"]);
  const mine = await listIssues({ supporterId: user.id });
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="page-title">Report a problem</h1>
      <ReportForm supportedIds={mine.map((issue) => issue.id)} />
    </div>
  );
}
