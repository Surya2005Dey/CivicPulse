import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser, HOME_BY_ROLE } from "@/lib/session";

export default async function Home() {
  const user = await getSessionUser();
  if (user) redirect(HOME_BY_ROLE[user.role]);
  return (
    <section className="space-y-4 py-10 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">Report it. Fix it. Prove it.</h1>
      <p className="mx-auto max-w-xl text-slate-600">
        A complaint is not resolved when an officer says so. It is resolved when the people affected confirm it.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link href="/citizen/report" className="btn">Report a problem</Link>
        <Link href="/scorecard" className="btn-secondary">See the public scorecard</Link>
      </div>
      <p className="muted">
        Fill in the report first and sign in when you send it. <Link href="/login" className="underline">Already have an account?</Link>
      </p>
    </section>
  );
}
