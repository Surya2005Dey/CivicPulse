import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { CATEGORIES, PRIORITIES, STATUSES } from "./constants";

const pointSchema = new Schema(
  {
    type: { type: String, enum: ["Point"], required: true, default: "Point" },
    coordinates: { type: [Number], required: true }, // [longitude, latitude]
  },
  { _id: false },
);

const historySchema = new Schema(
  {
    action: { type: String, required: true },
    from: String,
    to: { type: String, required: true },
    actorId: String,
    actorName: String,
    actorRole: String,
    note: String,
    at: { type: Date, required: true, default: Date.now },
  },
  { _id: false },
);

const voteSchema = new Schema(
  {
    userId: { type: String, required: true },
    verdict: { type: String, enum: ["fixed", "not_fixed"], required: true },
    note: String,
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

// An Issue is the physical problem. A Report is one person's submission about it.
const issueSchema = new Schema(
  {
    title: { type: String, required: true, maxlength: 120 },
    description: { type: String, required: true, maxlength: 2000 },
    category: { type: String, enum: CATEGORIES, required: true },
    priority: { type: String, enum: PRIORITIES, required: true, default: "medium" },
    status: { type: String, enum: STATUSES, required: true, default: "submitted" },
    location: { type: pointSchema, required: true },
    address: { type: String, maxlength: 200 },
    departmentKey: String,
    areaKey: String, // the ward or zone containing the location, if any
    reporterId: { type: String, required: true },
    supporterIds: { type: [String], default: [] }, // includes the reporter
    mediaId: String, // "before" photo or video from the first report
    assigneeId: String,
    assigneeName: String,
    fixMediaId: String, // "after" photo from the worker
    fixNote: String,
    fixDistanceMeters: Number, // how far from the issue the worker was when claiming the fix
    fixedAt: Date,
    resolvedAt: Date,
    votes: { type: [voteSchema], default: [] }, // cleared each time a new fix is claimed
    voterIds: { type: [String], default: [] }, // supporters at the moment the fix was claimed
    reopenCount: { type: Number, default: 0 },
    dueAt: { type: Date, required: true },
    escalationLevel: { type: Number, default: 0 },
    repeatOfId: String,
    duplicateOfId: String,
    history: { type: [historySchema], default: [] },
  },
  { timestamps: true },
);
issueSchema.index({ location: "2dsphere" });
issueSchema.index({ status: 1, category: 1 });
issueSchema.index({ departmentKey: 1, status: 1 });
issueSchema.index({ assigneeId: 1, status: 1 });
issueSchema.index({ supporterIds: 1 });

const reportSchema = new Schema(
  {
    issueId: { type: String, required: true, index: true },
    reporterId: { type: String, required: true, index: true },
    description: { type: String, maxlength: 2000 },
    mediaId: String,
    location: { type: pointSchema, required: true },
  },
  { timestamps: true },
);

const mediaSchema = new Schema(
  {
    ownerId: { type: String, required: true },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    data: Buffer, // used when no cloud storage is configured
    url: String, // used when stored in cloud storage
  },
  { timestamps: true },
);

const commentSchema = new Schema(
  {
    issueId: { type: String, required: true, index: true },
    authorId: { type: String, required: true },
    authorName: { type: String, required: true },
    authorRole: { type: String, required: true },
    body: { type: String, required: true, maxlength: 1000 },
  },
  { timestamps: true },
);

const notificationSchema = new Schema(
  {
    userId: { type: String, required: true },
    issueId: String,
    message: { type: String, required: true },
    readAt: Date,
  },
  { timestamps: true },
);
notificationSchema.index({ userId: 1, createdAt: -1 });

const departmentSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    categories: { type: [String], default: [] },
    slaHours: { type: Number, required: true, default: 72 },
  },
  { timestamps: true },
);

// A ward or campus zone: a circle on the map.
const areaSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    center: { type: pointSchema, required: true },
    radiusMeters: { type: Number, required: true },
  },
  { timestamps: true },
);

function model<S extends Schema>(name: string, schema: S) {
  return (mongoose.models[name] as Model<InferSchemaType<S>>) ?? mongoose.model(name, schema);
}

export const Issue = model("Issue", issueSchema);
export const Report = model("Report", reportSchema);
export const Media = model("Media", mediaSchema);
export const Comment = model("Comment", commentSchema);
export const Notification = model("Notification", notificationSchema);
export const Department = model("Department", departmentSchema);
export const Area = model("Area", areaSchema);
