export const ROLES = ["citizen", "officer", "worker", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const CATEGORIES = [
  "pothole",
  "road_damage",
  "garbage",
  "drainage",
  "streetlight",
  "water_leak",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  pothole: "Pothole",
  road_damage: "Damaged road",
  garbage: "Garbage",
  drainage: "Drainage",
  streetlight: "Broken streetlight",
  water_leak: "Water leakage",
  other: "Other",
};

export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const STATUSES = [
  "submitted",
  "verified",
  "assigned",
  "in_progress",
  "fixed",
  "confirmed",
  "closed_unconfirmed",
  "reopened",
  "rejected",
  "duplicate",
] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = {
  submitted: "Submitted",
  verified: "Verified",
  assigned: "Assigned",
  in_progress: "In progress",
  fixed: "Fixed, awaiting proof",
  confirmed: "Confirmed fixed",
  closed_unconfirmed: "Closed, unconfirmed",
  reopened: "Reopened",
  rejected: "Rejected",
  duplicate: "Merged as duplicate",
};

/** Statuses where the problem still needs work. */
export const OPEN_STATUSES: Status[] = [
  "submitted",
  "verified",
  "assigned",
  "in_progress",
  "reopened",
];

/** Distance within which an open issue of the same category is suggested as a duplicate. */
export const DUPLICATE_RADIUS_METERS = 50;
/** A new issue this soon after a fix at the same spot is flagged as a repeat (failed repair). */
export const REPEAT_WINDOW_DAYS = 90;
/** How long citizens have to confirm or reject a claimed fix. */
export const CONFIRM_WINDOW_HOURS = 72;
/** How long after "closed, unconfirmed" the original reporter may still reopen. */
export const LATE_REOPEN_DAYS = 7;
/** Votes from supporters (not the original reporter) needed to decide a fix. */
export const SUPPORTER_VOTES_NEEDED = 2;
export const MAX_REPORTS_PER_HOUR = 10;

/** Default time allowed to fix, in hours, for a medium priority issue. */
export const DEFAULT_SLA_HOURS = 72;
export const PRIORITY_SLA_FACTOR: Record<Priority, number> = {
  low: 2,
  medium: 1,
  high: 0.5,
  urgent: 0.25,
};

export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
// Vercel rejects request bodies above about 4.5 MB, so videos stay below that.
export const MAX_VIDEO_BYTES = 4 * 1024 * 1024;
export const MAX_UPLOADS_PER_DAY = 30;
// Files kept in the database, all users together. A free database holds about 500 MB.
export const MAX_STORED_MEDIA_BYTES = 300 * 1024 * 1024;
export const MAX_COMMENTS_PER_HOUR = 20;
export const MAX_NAME_LENGTH = 60;
