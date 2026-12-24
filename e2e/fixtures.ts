import { test as base, expect, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";
import { ageEarlierActivity, closeDb } from "./db";
import { BASE_URL } from "./env";

export type Who = "citizen" | "citizen2" | "officer" | "worker" | "worker2" | "admin";

export const ACCOUNTS: Record<Who, { email: string; name: string; home: string }> = {
  citizen: { email: "citizen@civicpulse.test", name: "Asha (citizen)", home: "/citizen" },
  citizen2: { email: "citizen2@civicpulse.test", name: "Ravi (citizen)", home: "/citizen" },
  officer: { email: "officer@civicpulse.test", name: "Officer Meera", home: "/officer" },
  worker: { email: "worker@civicpulse.test", name: "Worker Imran", home: "/worker" },
  worker2: { email: "worker2@civicpulse.test", name: "Worker Sana", home: "/worker" },
  admin: { email: "admin@civicpulse.test", name: "Admin", home: "/admin" },
};

export const stateFile = (who: Who) => `e2e/.auth/${who}.json`;

export type LatLng = { lat: number; lng: number };

/** A place no other test uses, so duplicate detection only sees what this test files. */
export const spot = (): LatLng => ({
  lat: Math.round((23 + Math.random()) * 1e6) / 1e6,
  lng: Math.round((88 + Math.random()) * 1e6) / 1e6,
});

/** About `meters` north of a point. */
export const north = (from: LatLng, meters: number): LatLng => ({ lat: from.lat + meters / 111_320, lng: from.lng });

export const unique = (text: string) => `${text} ${Math.random().toString(36).slice(2, 7)}`;

const BLANK_TILE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

export type ActorOptions = BrowserContextOptions & {
  /** Where the device says it is. Left out means the person has not allowed location. */
  at?: LatLng;
};

type Fixtures = {
  /** A new browser window signed in as one of the demo accounts, or signed out (null). */
  actor: (who: Who | null, options?: ActorOptions) => Promise<Page>;
  /** Console errors, page errors and 5xx answers from every window. Must be empty at the end. */
  problems: string[];
  /** Call for an error the test causes on purpose. */
  allowProblem: (pattern: RegExp) => void;
  fresh: void;
};

const allowed = new WeakMap<string[], RegExp[]>();

export async function watch(context: BrowserContext, problems: string[]) {
  await context.route(/tile\.openstreetmap\.org/, (route) => route.fulfill({ contentType: "image/png", body: BLANK_TILE }));
  context.on("page", (page) => attach(page, problems));
  context.pages().forEach((page) => attach(page, problems));
}

function attach(page: Page, problems: string[]) {
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const from = message.location().url;
    // Better Auth's sign-in rate limit: the helpers wait and try again.
    if (from.includes("/api/auth/") && message.text().includes("429")) return;
    problems.push(`console: ${message.text()} (on ${page.url()}, from ${from})`);
  });
  page.on("pageerror", (error) => {
    problems.push(`page error: ${error.message} (on ${page.url()})`);
  });
  page.on("response", (response) => {
    if (response.status() >= 500) problems.push(`HTTP ${response.status()} from ${response.url()}`);
  });
}

export const test = base.extend<Fixtures>({
  fresh: [
    async ({}, run) => {
      await ageEarlierActivity();
      await run();
      await closeDb();
    },
    { auto: true },
  ],

  problems: [
    async ({}, run) => {
      const problems: string[] = [];
      allowed.set(problems, []);
      await run(problems);
      const unexpected = problems.filter((p) => !allowed.get(problems)!.some((pattern) => pattern.test(p)));
      expect(unexpected, "console errors, page errors and server errors").toEqual([]);
    },
    { auto: true },
  ],

  allowProblem: async ({ problems }, run) => {
    await run((pattern) => void allowed.get(problems)!.push(pattern));
  },

  // The built-in page is watched too.
  context: async ({ context, problems }, run) => {
    await watch(context, problems);
    await run(context);
  },

  actor: async ({ browser, problems }, run) => {
    const contexts: BrowserContext[] = [];
    await run(async (who, { at, ...options } = {}) => {
      const context = await browser.newContext({
        baseURL: BASE_URL,
        ...(who && { storageState: stateFile(who) }),
        ...(at && { geolocation: { latitude: at.lat, longitude: at.lng, accuracy: 8 }, permissions: ["geolocation"] }),
        ...options,
      });
      contexts.push(context);
      await watch(context, problems);
      return context.newPage();
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect };
