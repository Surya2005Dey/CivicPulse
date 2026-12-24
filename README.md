# CivicPulse

**Report it. Fix it. Prove it.** A civic issue platform where a complaint is not resolved when an officer says so. It is resolved when the people affected confirm it.

**Live site:** https://civicpulse-delta-seven.vercel.app

## Run it on your computer

You need Node.js 24 and a Postgres database. This project uses [Neon](https://neon.com).

```powershell
npm install
```

Create your settings file (skip this if `.env.local` already exists):

```powershell
Copy-Item .env.example .env.local
```

Put your database addresses in `DATABASE_URL` (Neon's pooled connection) and `DATABASE_URL_UNPOOLED` (the direct one). Both are behind the **Connect** button in the Neon console.

Put a long random value in `BETTER_AUTH_SECRET` and `CRON_SECRET`. This prints one:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Create the tables:

```powershell
npm run db:migrate
```

Create the demo accounts and sample issues. `--allow-remote` is needed because the database is not on your computer, so never run this on the database of a public site:

```powershell
npx tsx scripts/seed.ts --allow-remote
```

Then start the app:

```powershell
npm run dev
```

Open http://localhost:3100. If another program already uses that port, change the number in the `dev` script in `package.json` and `BETTER_AUTH_URL` in `.env.local`. The login page has one-click demo accounts for each role. Their shared password is in `src/lib/demo.ts`.

## What each role does

| Role | Can do |
|---|---|
| Citizen | Report with photo or video and automatic GPS (sign in only when sending), support an existing issue, confirm or reject a fix |
| Department officer | Verify, reject, merge duplicates, assign and reassign |
| Field worker | Start work, upload the "after" photo |
| Super admin | Everything an officer can, plus departments, time limits, areas, user roles |
| Anyone | See the public scorecard by department and by area, and fill in a report before signing in |

## How it works

```
Submitted -> Verified -> Assigned -> In progress -> Fixed (claimed) -> Confirmed
                                                        |-> Reopened -> Assigned
                                                        |-> Closed, unconfirmed
```

- **Proof of Fix.** The original reporter's answer decides. If they do not answer in 72 hours, supporters are counted: two are needed to confirm. With no decision it becomes "Closed, unconfirmed", which is never counted as fixed.
- **Only people affected before the fix can vote**, so joining afterwards to sway the result does not work.
- **Duplicates.** Open issues of the same category within 50 m are suggested before a new one is filed.
- **Areas.** The admin draws areas (wards, campus zones) as a centre and radius. Each new issue joins the area it falls in.
- **Deadlines.** Each department sets hours to fix, adjusted by priority. Overdue issues escalate. A failed fix does not reset the deadline.
- **Repeat problems.** The same kind of issue at the same spot within 90 days of a fix is flagged.

## Database

| Table | Holds |
|---|---|
| `user`, `session`, `account`, `verification` | Sign-in (Better Auth). `user.role` decides what someone may do |
| `issues` | One row per physical problem |
| `issue_supporters`, `issue_votes`, `issue_history` | Who is affected, who confirmed or rejected a fix, every status change |
| `reports` | Each person's own submission about an issue |
| `departments`, `areas` | Routing, time limits, wards or zones |
| `media`, `comments`, `notifications`, `limit_slots` | Photos and videos, discussion, updates, rate limiting |

The schema is `src/lib/schema.ts` and the SQL made from it is in `drizzle/`. After changing the schema, run `npm run db:generate` and then `npm run db:migrate`.

## Code map

| Path | What is there |
|---|---|
| `src/lib/schema.ts`, `src/lib/db.ts` | Tables and the connection (Drizzle ORM) |
| `src/lib/workflow.ts` | Who may move an issue where, vote rules, scoring. No database code |
| `src/lib/service.ts` | The only place that changes issues. Checks permission and writes history |
| `src/lib/queries.ts`, `src/lib/analytics.ts` | Reading and reporting |
| `src/app/actions/` | Server actions, the app's write API |
| `src/app/{citizen,officer,worker,admin}/` | Screens for each role |
| `tests/` | Rules, service, permissions, analytics, file handling |

## Tests

Rules, services and permissions, on a real Postgres that starts by itself from `node_modules` and is thrown away afterwards. Your data is not touched:

```powershell
npm test
```

Every role's screens in a real browser (Microsoft Edge; set `E2E_CHANNEL=chrome` to use Chrome). This builds the app, serves it on port 3200 (set `E2E_PORT` to change it) with its own throwaway database, and takes about five minutes. To run it against a hosted database instead (such as a Neon branch), set `E2E_DATABASE_URL` to a database named `civicpulse_e2e`, which gets emptied:

```powershell
npm run e2e
```

`.github/workflows/ci.yml` runs lint, type-check, `npm test` and the build on each push. It does not run the browser tests.

## Put it online (Vercel and Neon)

1. Push this folder to GitHub and import it in Vercel. (The live site above was deployed from this folder with `npx vercel deploy --prod`, so a push does not update it.)
2. In Vercel, add `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (your site's address) and `CRON_SECRET`.
3. Use a database without demo accounts: a new Neon branch or database, set up with `npm run db:migrate`.
4. Deploy. Create your own account on the site, then make it the admin in Neon's SQL editor: `update "user" set role = 'admin' where email = 'you@example.com';`
5. Sign in as admin and create your departments and areas. Other people sign up, and you give them roles.

`vercel.json` runs the app in Singapore (`sin1`), next to the database. If your database is elsewhere, change it: a far database makes every page slow.

**Do not set `NEXT_PUBLIC_DEMO_LOGINS=true` or run the seed on a public site.** Anyone could then sign in as admin.

### Scheduled job

`vercel.json` runs `/api/cron/sweep` once a day, which is the free plan's limit. So closing unanswered fixes and escalating overdue issues can happen up to a day late. For hourly runs, have any scheduler call that address with the header `Authorization: Bearer <CRON_SECRET>`.

### Optional services

| Settings | Effect | Without them |
|---|---|---|
| `RESEND_API_KEY`, `EMAIL_FROM` | Email updates to people who verified their address | In-app notifications only |
| `CLOUDINARY_*` | Photos and videos stored in Cloudinary | Stored in the database |

These two have been written against the providers' documentation but **never run against a real account**. Test them once after adding your keys.

## Limits to know

- Photos and GPS positions can be faked. The worker's distance from the spot is recorded, not enforced.
- Photos are converted to JPEG and stripped of location data. MP4 location data is blanked. WebM files are stored as they are.
- With Cloudinary on, anyone holding a file's link can view it.
- Videos are limited to 4 MB.
- Storing files in the database fills a free plan quickly, so uploads stop at 300 MB for all users together. Use Cloudinary for real use.
- Accounts do not have to verify their email, so one person can make several.
- The map uses OpenStreetMap's free tiles, which are meant for light use.

## Talking about it in an interview

- Why `issues` and `reports` are separate: many people, one physical problem.
- How two people acting at once cannot both succeed: each status change is conditional on the old status.
- Why the reporter's vote comes first, and how that stops fake confirmations.
- Finding duplicates by location: an indexed square search, then the exact distance.
- Transactions and row locks, so a status change and its history are saved together.
