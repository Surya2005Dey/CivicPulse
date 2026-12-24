// Demo accounts for local testing only. `npm run seed` creates them.
// The login page shows them only when NEXT_PUBLIC_DEMO_LOGINS is "true".
export const DEMO_PASSWORD = "Demo@12345";

export const DEMO_ACCOUNTS = [
  { email: "citizen@civicpulse.test", name: "Asha (citizen)", role: "citizen" },
  { email: "citizen2@civicpulse.test", name: "Ravi (citizen)", role: "citizen" },
  { email: "officer@civicpulse.test", name: "Officer Meera", role: "officer" },
  { email: "worker@civicpulse.test", name: "Worker Imran", role: "worker", departmentKey: "roads" },
  { email: "worker2@civicpulse.test", name: "Worker Sana", role: "worker", departmentKey: "sanitation" },
  { email: "worker3@civicpulse.test", name: "Worker Kiran", role: "worker", departmentKey: "electrical" },
  { email: "worker4@civicpulse.test", name: "Worker Dev", role: "worker", departmentKey: "water" },
  { email: "admin@civicpulse.test", name: "Admin", role: "admin" },
] as const;
