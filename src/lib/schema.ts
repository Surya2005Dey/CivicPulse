// The whole database. After changing it run `npm run db:generate`, then `npm run db:migrate`.
import { relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  timestamp,
} from "drizzle-orm/pg-core";
import { CATEGORIES, PRIORITIES, ROLES, STATUSES } from "./constants";

// Postgres refuses the NUL character, which a crafted request can send. It is dropped on the way in.
const text = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => value.replaceAll("\0", ""),
});
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const createdAt = () => time("created_at").notNull().defaultNow().$defaultFn(() => new Date());
const updatedAt = () => time("updated_at").notNull().defaultNow().$defaultFn(() => new Date()).$onUpdate(() => new Date());

export const roleEnum = pgEnum("role", ROLES);
export const categoryEnum = pgEnum("category", CATEGORIES);
export const priorityEnum = pgEnum("priority", PRIORITIES);
export const statusEnum = pgEnum("status", STATUSES);
export const verdictEnum = pgEnum("verdict", ["fixed", "not_fixed"]);

// ---- Sign-in tables. Better Auth writes them. ----

export const user = pgTable("user", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  role: roleEnum("role").notNull().default("citizen"),
  departmentKey: text("department_key"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  "session",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: time("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: time("access_token_expires_at"),
    refreshTokenExpiresAt: time("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: time("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// ---- The app. ----

export const departments = pgTable("departments", {
  id: id(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  categories: text("categories").array().notNull().default(sql`'{}'::text[]`),
  slaHours: integer("sla_hours").notNull().default(72),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A ward or campus zone: a circle on the map. */
export const areas = pgTable("areas", {
  id: id(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  radiusMeters: integer("radius_meters").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const media = pgTable(
  "media",
  {
    id: id(),
    ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    data: bytea("data"), // used when no cloud storage is configured
    url: text("url"), // used when stored in cloud storage
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("media_owner_idx").on(t.ownerId, t.createdAt)],
);

// An issue is the physical problem. A report is one person's submission about it.
export const issues = pgTable(
  "issues",
  {
    id: id(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    category: categoryEnum("category").notNull(),
    priority: priorityEnum("priority").notNull().default("medium"),
    status: statusEnum("status").notNull().default("submitted"),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    address: text("address"),
    departmentKey: text("department_key"),
    areaKey: text("area_key"), // the ward or zone containing the location, if any
    reporterId: text("reporter_id").notNull().references(() => user.id),
    mediaId: text("media_id").references(() => media.id, { onDelete: "set null" }), // "before" photo or video
    assigneeId: text("assignee_id").references(() => user.id, { onDelete: "set null" }),
    assigneeName: text("assignee_name"),
    fixMediaId: text("fix_media_id").references(() => media.id, { onDelete: "set null" }), // "after" photo
    fixNote: text("fix_note"),
    fixDistanceMeters: integer("fix_distance_meters"), // how far away the worker was when claiming the fix
    fixedAt: time("fixed_at"),
    resolvedAt: time("resolved_at"),
    voterIds: text("voter_ids").array().notNull().default(sql`'{}'::text[]`), // supporters when the fix was claimed
    reopenCount: integer("reopen_count").notNull().default(0),
    dueAt: time("due_at").notNull(),
    escalationLevel: integer("escalation_level").notNull().default(0),
    repeatOfId: text("repeat_of_id").references((): AnyPgColumn => issues.id, { onDelete: "set null" }),
    duplicateOfId: text("duplicate_of_id").references((): AnyPgColumn => issues.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("issues_location_idx").on(t.lat, t.lng),
    index("issues_status_category_idx").on(t.status, t.category),
    index("issues_department_status_idx").on(t.departmentKey, t.status),
    index("issues_assignee_status_idx").on(t.assigneeId, t.status),
    index("issues_reporter_created_idx").on(t.reporterId, t.createdAt),
    check("issues_title_length", sql`char_length(${t.title}) <= 120`),
    check("issues_description_length", sql`char_length(${t.description}) <= 2000`),
    check("issues_location_range", sql`${t.lat} between -90 and 90 and ${t.lng} between -180 and 180`),
  ],
);

const issueId = () => text("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" });

/** Everyone affected by an issue, the reporter included. */
export const issueSupporters = pgTable(
  "issue_supporters",
  {
    issueId: issueId(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.userId] }), index("issue_supporters_user_idx").on(t.userId)],
);

/** Answers to "is it really fixed?". Cleared each time a new fix is claimed. */
export const issueVotes = pgTable(
  "issue_votes",
  {
    issueId: issueId(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    verdict: verdictEnum("verdict").notNull(),
    note: text("note"),
    at: time("at").notNull().defaultNow().$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.userId] })],
);

export const issueHistory = pgTable(
  "issue_history",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    issueId: issueId(),
    action: text("action").notNull(),
    from: text("from_status"),
    to: text("to_status").notNull(),
    actorId: text("actor_id"), // empty when the system acted
    actorName: text("actor_name"),
    actorRole: text("actor_role"),
    note: text("note"),
    at: time("at").notNull().defaultNow().$defaultFn(() => new Date()),
  },
  (t) => [index("issue_history_issue_idx").on(t.issueId, t.id)],
);

export const reports = pgTable(
  "reports",
  {
    id: id(),
    issueId: issueId(),
    reporterId: text("reporter_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    description: text("description"),
    mediaId: text("media_id").references(() => media.id, { onDelete: "set null" }),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("reports_issue_idx").on(t.issueId), index("reports_reporter_idx").on(t.reporterId)],
);

export const comments = pgTable(
  "comments",
  {
    id: id(),
    issueId: issueId(),
    authorId: text("author_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    authorName: text("author_name").notNull(),
    authorRole: text("author_role").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("comments_issue_idx").on(t.issueId, t.createdAt),
    index("comments_author_idx").on(t.authorId, t.createdAt),
    check("comments_body_length", sql`char_length(${t.body}) <= 1000`),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    issueId: text("issue_id").references(() => issues.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    readAt: time("read_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)],
);

/** Work that has started but is not saved yet. See limits.ts. */
export const limitSlots = pgTable("limit_slots", {
  key: text("key").primaryKey(),
  pending: integer("pending").notNull().default(0),
  at: time("at").notNull(),
});

export const issueRelations = relations(issues, ({ many }) => ({
  supporters: many(issueSupporters),
  votes: many(issueVotes),
  history: many(issueHistory),
}));
export const supporterRelations = relations(issueSupporters, ({ one }) => ({
  issue: one(issues, { fields: [issueSupporters.issueId], references: [issues.id] }),
}));
export const voteRelations = relations(issueVotes, ({ one }) => ({
  issue: one(issues, { fields: [issueVotes.issueId], references: [issues.id] }),
}));
export const historyRelations = relations(issueHistory, ({ one }) => ({
  issue: one(issues, { fields: [issueHistory.issueId], references: [issues.id] }),
}));
