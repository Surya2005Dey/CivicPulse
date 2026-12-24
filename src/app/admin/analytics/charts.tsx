export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="card">
      <dt className="muted">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{value}</dd>
      {hint && <dd className="muted">{hint}</dd>}
    </div>
  );
}

/** Horizontal bars. Every value is also written as text, so the bar itself is decoration. */
export function BarChart({ title, rows }: { title: string; rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure className="card">
      <figcaption className="section-title mb-3">{title}</figcaption>
      {rows.length === 0 ? (
        <p className="muted">Nothing to show yet.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.label} className="grid grid-cols-[minmax(7rem,12rem)_1fr_3rem] items-center gap-3 text-sm">
              <span>{row.label}</span>
              <span aria-hidden="true" className="h-3 rounded bg-slate-100">
                <span className="block h-3 rounded bg-indigo-600" style={{ width: `${(row.value / max) * 100}%` }} />
              </span>
              <span className="text-right font-medium tabular-nums">{row.value}</span>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}
