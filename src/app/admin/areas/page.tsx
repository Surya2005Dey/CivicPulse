import type { Metadata } from "next";
import Link from "next/link";
import { createAreaAction, deleteAreaAction, reassignAreasAction, updateAreaAction } from "@/app/actions/admin";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { LocationPicker } from "@/components/map/LocationPicker";
import { listAreas, type AreaSummary } from "@/lib/queries";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Areas · CivicPulse" };

function Fields({ area }: { area?: AreaSummary }) {
  return (
    <>
      <div className="mb-3 grid gap-3 sm:grid-cols-3">
        <label>
          <span className="label">Name</span>
          <input className="input" name="name" required minLength={2} maxLength={60} defaultValue={area?.name} />
        </label>
        {!area && (
          <label>
            <span className="label">Key</span>
            <input className="input" name="key" required maxLength={32} />
          </label>
        )}
        <label>
          <span className="label">Radius in metres</span>
          <input
            className="input"
            name="radiusMeters"
            type="number"
            required
            min={20}
            max={50000}
            step={1}
            defaultValue={area?.radiusMeters ?? 200}
          />
        </label>
      </div>
      <fieldset className="mb-3">
        <legend className="label">Centre</legend>
        {area && (
          <p className="muted mb-2">
            Drag the pin only if you want to move the centre.
          </p>
        )}
        <LocationPicker initial={area && { lat: area.lat, lng: area.lng }} />
      </fieldset>
    </>
  );
}

export default async function AreasPage({ searchParams }: { searchParams: Promise<{ edit?: string | string[] }> }) {
  await requireUser(["admin"]);
  const { edit } = await searchParams;
  const areas = await listAreas();
  // One form at a time, so the page never holds more than one map.
  const editing = areas.find((a) => a.id === edit);

  return (
    <>
      <div>
        <h1 className="page-title">Areas</h1>
        <p className="muted">
          Wards or campus zones, shown on the public scorecard. A new issue belongs to the area whose circle contains
          it, or the nearest centre if several do. Changes apply to new issues.
        </p>
      </div>

      <section className="card overflow-x-auto">
        {areas.length === 0 ? (
          <p className="muted">No areas yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Area</th>
                <th scope="col">Key</th>
                <th scope="col">Centre</th>
                <th scope="col">Radius</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {areas.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{a.name}</th>
                  <td>{a.key}</td>
                  <td>
                    {a.lat.toFixed(5)}, {a.lng.toFixed(5)}
                  </td>
                  <td>{a.radiusMeters} m</td>
                  <td>
                    <Link href={`/admin/areas?edit=${a.id}`} className="underline">
                      Edit<span className="sr-only"> {a.name}</span>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {editing ? (
        // key: a fresh form and map for each area
        <section key={editing.id} className="card">
          <h2 className="section-title mb-3">Edit {editing.name}</h2>
          <ActionForm action={updateAreaAction} success="Saved.">
            <input type="hidden" name="areaId" value={editing.id} />
            <Fields area={editing} />
            <div className="flex flex-wrap items-center gap-2">
              <SubmitButton>Save changes</SubmitButton>
              <Link href="/admin/areas" className="btn-secondary">Close</Link>
            </div>
          </ActionForm>
          <ActionForm action={deleteAreaAction} className="mt-6 border-t border-slate-100 pt-4">
            <input type="hidden" name="areaId" value={editing.id} />
            <label className="mb-2 flex items-center gap-1.5 text-sm">
              <input type="checkbox" required />
              Yes, delete this area. Its issues move to an overlapping area, or to none.
            </label>
            <SubmitButton className="btn-danger">Delete area</SubmitButton>
          </ActionForm>
        </section>
      ) : (
        <section key="new" className="card">
          <h2 className="section-title mb-3">New area</h2>
          <ActionForm action={createAreaAction} success="Area created.">
            {/* key: a new area must not start with the previous one's pin */}
            <Fields key={areas.length} />
            <SubmitButton>Create area</SubmitButton>
          </ActionForm>
        </section>
      )}

      <section className="card">
        <h2 className="section-title">Existing issues</h2>
        <p className="muted mb-2">Place every issue again, including closed ones, using the areas as they are now.</p>
        <ActionForm action={reassignAreasAction} success="Existing issues updated.">
          <SubmitButton className="btn-secondary">Reassign existing issues</SubmitButton>
        </ActionForm>
      </section>
    </>
  );
}
