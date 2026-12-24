// Creates the demo accounts, departments and a few sample issues. Safe to run again.
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const uri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/civicpulse";
  if (!/\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri) && !process.argv.includes("--allow-remote")) {
    throw new Error("Refusing to seed demo accounts into a remote database. Pass --allow-remote if you really mean it.");
  }

  const { auth } = await import("../src/lib/auth");
  const { connectDb } = await import("../src/lib/db");
  const { DEMO_ACCOUNTS, DEMO_PASSWORD } = await import("../src/lib/demo");
  const { Area, Department, Issue } = await import("../src/lib/models");
  const { createIssue, reassignAreas } = await import("../src/lib/service");
  const { listUsers, updateUserRole } = await import("../src/lib/users");

  await connectDb();
  await Issue.syncIndexes();

  const departments = [
    { key: "roads", name: "Roads", categories: ["pothole", "road_damage"], slaHours: 96 },
    { key: "sanitation", name: "Sanitation", categories: ["garbage", "drainage"], slaHours: 48 },
    { key: "electrical", name: "Electrical", categories: ["streetlight"], slaHours: 72 },
    { key: "water", name: "Water supply", categories: ["water_leak"], slaHours: 24 },
  ];
  for (const department of departments) {
    await Department.updateOne({ key: department.key }, { $setOnInsert: department }, { upsert: true });
  }

  // Before the sample issues, so that new ones land in an area straight away.
  const areas = [
    { key: "main-gate", name: "Main gate", lat: 22.5726, lng: 88.3639, radiusMeters: 100 },
    { key: "hostel", name: "Hostel and canteen", lat: 22.5739, lng: 88.3656, radiusMeters: 150 },
    { key: "academic", name: "Academic zone", lat: 22.5718, lng: 88.3627, radiusMeters: 150 },
  ];
  let addedAreas = 0;
  for (const { lat, lng, ...area } of areas) {
    const center = { type: "Point", coordinates: [lng, lat] };
    const result = await Area.updateOne({ key: area.key }, { $setOnInsert: { ...area, center } }, { upsert: true });
    addedAreas += result.upsertedCount;
  }
  // Issues that were there before the areas need placing once.
  if (addedAreas) await reassignAreas();

  const existing = new Set((await listUsers()).map((u) => u.email));
  for (const account of DEMO_ACCOUNTS) {
    if (!existing.has(account.email)) {
      await auth.api.signUpEmail({ body: { email: account.email, password: DEMO_PASSWORD, name: account.name } });
    }
    const user = (await listUsers()).find((u) => u.email === account.email)!;
    await updateUserRole(user.id, account.role, "departmentKey" in account ? account.departmentKey : undefined);
  }

  if ((await Issue.countDocuments()) === 0) {
    const citizen = (await listUsers()).find((u) => u.email === "citizen@civicpulse.test")!;
    const samples = [
      ["Deep pothole near the main gate", "pothole", "high", 22.5726, 88.3639, "Main gate road"],
      ["Garbage piling up behind the hostel", "garbage", "medium", 22.5741, 88.3652, "Hostel block B"],
      ["Streetlight not working on the library path", "streetlight", "medium", 22.5718, 88.3625, "Library path"],
      ["Water pipe leaking near the canteen", "water_leak", "urgent", 22.5733, 88.3661, "Canteen"],
    ] as const;
    for (const [title, category, priority, lat, lng, address] of samples) {
      await createIssue(citizen, { title, category, priority, lat, lng, address, description: `${title}. Sample data for the demo.` });
    }
  }

  console.log("Seed complete.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
