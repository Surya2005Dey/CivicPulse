import { redirect } from "next/navigation";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@/lib/demo";
import { getSessionUser, HOME_BY_ROLE } from "@/lib/session";
import { LoginForm } from "./LoginForm";

export default async function LoginPage() {
  const user = await getSessionUser();
  if (user) redirect(HOME_BY_ROLE[user.role]);
  const demo = process.env.NEXT_PUBLIC_DEMO_LOGINS === "true";
  return <LoginForm demoAccounts={demo ? [...DEMO_ACCOUNTS] : []} demoPassword={demo ? DEMO_PASSWORD : ""} />;
}
