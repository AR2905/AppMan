import {
  Schema,
  model,
  models,
  type InferSchemaType,
  type Model,
} from "mongoose";

const PRIORITY_LEVELS = [
  "must-master",
  "must-know",
  "important",
  "good-to-know",
  "advanced",
] as const;

const checkpointSchema = new Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
  },
  { _id: false },
);

const topicSchema = new Schema(
  {
    id: { type: String, required: true },
    title: { type: String, required: true },
    priority: {
      type: String,
      enum: PRIORITY_LEVELS,
      default: "important",
    },
    checkpoints: { type: [checkpointSchema], default: [] },
  },
  { _id: false },
);

const stackSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    priority: {
      type: String,
      enum: PRIORITY_LEVELS,
      default: "important",
    },
    description: { type: String, default: "" },
    topics: { type: [topicSchema], default: [] },
  },
  { _id: false },
);

const tabPrioritySchema = new Schema(
  {
    level: { type: String, required: true },
    topics: { type: String, required: true },
  },
  { _id: false },
);

const tabSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    tagline: { type: String, default: "" },
    note: { type: String, default: "" },
    priorities: { type: [tabPrioritySchema], default: [] },
    stacks: { type: [stackSchema], default: [] },
  },
  { _id: false },
);

const historyPointSchema = new Schema(
  {
    at: { type: String, required: true },
    done: { type: Number, required: true },
    total: { type: Number, required: true },
    percent: { type: Number, required: true },
  },
  { _id: false },
);

const preparationStateSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: "default" },
    tabs: { type: [tabSchema], default: [] },
    checked: { type: Schema.Types.Mixed, default: {} },
    history: { type: [historyPointSchema], default: [] },
  },
  { timestamps: true, minimize: false },
);

export type PreparationStateDocument = InferSchemaType<
  typeof preparationStateSchema
>;

export const PreparationState =
  (models.PreparationState as Model<PreparationStateDocument>) ||
  model<PreparationStateDocument>("PreparationState", preparationStateSchema);
