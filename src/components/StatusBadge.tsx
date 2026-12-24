import { STATUS_LABELS, type Priority, type Status } from "@/lib/constants";

const STATUS_STYLES: Record<Status, string> = {
  submitted: "bg-slate-200 text-slate-800",
  verified: "bg-sky-100 text-sky-800",
  assigned: "bg-indigo-100 text-indigo-800",
  in_progress: "bg-amber-100 text-amber-800",
  fixed: "bg-violet-100 text-violet-800",
  confirmed: "bg-emerald-100 text-emerald-800",
  closed_unconfirmed: "bg-slate-200 text-slate-600",
  reopened: "bg-rose-100 text-rose-800",
  rejected: "bg-slate-300 text-slate-700",
  duplicate: "bg-slate-200 text-slate-600",
};

const PRIORITY_STYLES: Record<Priority, string> = {
  low: "bg-slate-100 text-slate-600",
  medium: "bg-sky-50 text-sky-700",
  high: "bg-amber-100 text-amber-800",
  urgent: "bg-rose-100 text-rose-800",
};

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`badge ${STATUS_STYLES[status]}`}>{STATUS_LABELS[status]}</span>;
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  return <span className={`badge capitalize ${PRIORITY_STYLES[priority]}`}>{priority}</span>;
}
