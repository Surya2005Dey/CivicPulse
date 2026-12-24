import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "./db";
import { ServiceError } from "./errors";
import { limitSlots } from "./schema";

const STALE_MS = 60_000; // a slot left behind by a crashed server is forgotten after this

/** Counts work that has started but is not saved yet, so requests sent together cannot all slip under a limit. */
export async function withinLimit<T>(
  key: string,
  max: number,
  countSaved: () => PromiseLike<number>,
  message: string,
  work: () => Promise<T>,
): Promise<T> {
  await db
    .update(limitSlots)
    .set({ pending: 0 })
    .where(and(eq(limitSlots.key, key), lt(limitSlots.at, new Date(Date.now() - STALE_MS))));
  const [slot] = await db
    .insert(limitSlots)
    .values({ key, pending: 1, at: new Date() })
    .onConflictDoUpdate({ target: limitSlots.key, set: { pending: sql`${limitSlots.pending} + 1`, at: new Date() } })
    .returning();
  try {
    if ((await countSaved()) + slot.pending > max) throw new ServiceError(message);
    return await work();
  } finally {
    // The work is already saved: a failure here must not report it as failed. Stale slots expire.
    await db
      .update(limitSlots)
      .set({ pending: sql`${limitSlots.pending} - 1` })
      .where(eq(limitSlots.key, key))
      .catch((error) => console.error("limit slot not released", error));
  }
}
