import Form from "next/form";
import Link from "next/link";
import { CATEGORIES, CATEGORY_LABELS, PRIORITIES, STATUSES, STATUS_LABELS } from "@/lib/constants";
import type { Filters } from "./queue";

/** A plain GET form, so a filtered view has its own URL. */
export function FilterBar({ action, filters }: { action: string; filters: Filters }) {
  return (
    // The key resets the selects when the URL changes through a link.
    <Form key={JSON.stringify(filters)} action={action} className="card flex flex-wrap items-end gap-3">
      <label className="min-w-40 flex-1">
        <span className="label">Status</span>
        <select name="status" defaultValue={filters.status} className="input">
          <option value="active">Active (not finished)</option>
          <option value="all">All statuses</option>
          <option value="needs_assignment">Needs assignment</option>
          {STATUSES.map((status) => (
            <option key={status} value={status}>{STATUS_LABELS[status]}</option>
          ))}
        </select>
      </label>
      <label className="min-w-40 flex-1">
        <span className="label">Category</span>
        <select name="category" defaultValue={filters.category ?? ""} className="input">
          <option value="">All categories</option>
          {CATEGORIES.map((category) => (
            <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>
          ))}
        </select>
      </label>
      <label className="min-w-32 flex-1">
        <span className="label">Priority</span>
        <select name="priority" defaultValue={filters.priority ?? ""} className="input capitalize">
          <option value="">All priorities</option>
          {PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>{priority}</option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 py-2 text-sm">
        <input type="checkbox" name="overdue" value="1" defaultChecked={filters.overdue} />
        Overdue only
      </label>
      <button type="submit" className="btn">Apply</button>
      <Link href={action} className="btn-secondary">Reset</Link>
    </Form>
  );
}
