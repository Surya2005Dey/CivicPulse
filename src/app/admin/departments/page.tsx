import type { Metadata } from "next";
import { createDepartmentAction, updateDepartmentAction } from "@/app/actions/admin";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { CATEGORIES, CATEGORY_LABELS, DEFAULT_SLA_HOURS, type Category } from "@/lib/constants";
import { connectDb } from "@/lib/db";
import { Department } from "@/lib/models";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Departments · CivicPulse" };

type Values = { id: string; name: string; key: string; categories: string[]; slaHours: number };

function Fields({ values, owners }: { values?: Values; owners: Map<string, Values> }) {
  const ownerOf = (c: Category) => {
    const owner = owners.get(c);
    return owner && owner.id !== values?.id ? owner.name : undefined;
  };
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          <span className="label">Name</span>
          <input className="input" name="name" required minLength={2} maxLength={60} defaultValue={values?.name} />
        </label>
        <label>
          <span className="label">Key</span>
          <input className="input" name="key" required maxLength={32} defaultValue={values?.key} />
        </label>
        <label>
          <span className="label">Hours to fix (medium priority)</span>
          <input
            className="input"
            name="slaHours"
            type="number"
            required
            min={1}
            max={8760}
            step={1}
            defaultValue={values?.slaHours ?? DEFAULT_SLA_HOURS}
          />
        </label>
      </div>
      <fieldset className="my-3">
        <legend className="label">Categories</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {CATEGORIES.map((c) => (
            <label key={c} className="flex items-center gap-1.5">
              <input type="checkbox" name="categories" value={c} defaultChecked={values?.categories.includes(c)} />
              {CATEGORY_LABELS[c]}
              {ownerOf(c) && <span className="muted">(in {ownerOf(c)})</span>}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}

export default async function DepartmentsPage() {
  await requireUser(["admin"]);
  await connectDb();
  const departments: Values[] = (await Department.find().sort({ name: 1 }).lean()).map((d) => ({
    id: String(d._id),
    name: d.name,
    key: d.key,
    categories: [...d.categories],
    slaHours: d.slaHours,
  }));
  const owners = new Map(departments.flatMap((d) => d.categories.map((c) => [c, d] as const)));

  return (
    <>
      <div>
        <h1 className="page-title">Departments</h1>
        <p className="muted">
          Each category belongs to at most one department. Routing and time limits apply to new issues.
        </p>
      </div>

      {departments.map((d) => (
        <section key={d.id} className="card">
          <h2 className="section-title mb-3">{d.name}</h2>
          <ActionForm action={updateDepartmentAction} success="Saved.">
            <input type="hidden" name="departmentId" value={d.id} />
            <Fields values={d} owners={owners} />
            <SubmitButton>Save changes</SubmitButton>
          </ActionForm>
        </section>
      ))}

      <section className="card">
        <h2 className="section-title mb-3">New department</h2>
        <ActionForm action={createDepartmentAction} success="Department created.">
          <Fields owners={owners} />
          <SubmitButton>Create department</SubmitButton>
        </ActionForm>
      </section>
    </>
  );
}
