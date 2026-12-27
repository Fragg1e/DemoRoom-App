import { Schema, model, type Types } from "mongoose";
import { z } from "zod";
import { objectIdSchema } from "../validation/demoSchemas.js";

export const demoParamsSchema = z.object({
    params: z.object({ id: objectIdSchema })
});

export const demoDetailsSchema = z.object({
    body: z.object({
        title: z.string().trim().min(1).max(200),
        description: z.string().trim().min(1).max(5000),
        bandId: objectIdSchema,
        tempo: z.number().min(1).max(400).optional(),
        key: z.string().trim().max(30).optional()
    })
});

export const updateDemoSchema = z.object({
    body: demoDetailsSchema.shape.body.omit({ bandId: true })
});

export const demoPatchSchema = z.object({
    body: updateDemoSchema.shape.body
        .partial()
        .refine((value) => Object.keys(value).length > 0, "At least one field is required")
});

const demoSchema = new Schema<IDemo>({
    title: {
        type: String,
        required: true,
        trim: true
    },
    description: {
        type: String,
        required: true,
        trim: true
    },
    bandId: {
        type: Schema.Types.ObjectId,
        ref: "Band",
        required: true
    },
    tempo: {
        type: Number,
        min: 1
    },
    key: {
        type: String,
        trim: true
    },
    userId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    shareToken: { type: String, select: false, unique: true, sparse: true },
    listenToken: { type: String, select: false, unique: true, sparse: true },
    withdrawnAt: { type: Date, select: false },
    pendingIds: { type: [Schema.Types.ObjectId], ref: "User", select: false },
    listenerIds: { type: [Schema.Types.ObjectId], ref: "User", select: false },
    reviewVersionId: { type: Schema.Types.ObjectId, select: false },
    currentVersionId: {
        type: Schema.Types.ObjectId,
        ref: "DemoVersion",
        default: null
    }
}, {
    timestamps: true,
    // select:false only applies to queries. Newly created documents also reach res.json().
    toJSON: {
        transform(_doc, result) {
            delete result.reviewVersionId;
            delete result.shareToken;
            delete result.listenToken;
            delete result.pendingIds;
            delete result.listenerIds;
        }
    }
});

export interface IDemo {
    withdrawnAt?: Date;
    updatedAt?: Date;
    title: string;
    description: string;
    bandId: Types.ObjectId;
    tempo?: number | null;
    key?: string | null;
    userId: Types.ObjectId;
    shareToken?: string;
    listenToken?: string;
    pendingIds?: Types.ObjectId[];
    listenerIds?: Types.ObjectId[];
    reviewVersionId?: Types.ObjectId;
    currentVersionId: Types.ObjectId | null;
}

export const availableDemo = { withdrawnAt: { $exists: false } };

demoSchema.index({ bandId: 1, updatedAt: -1, _id: -1 });
demoSchema.index({ listenerIds: 1, updatedAt: -1, _id: -1 });
export const DemoModel = model<IDemo>("Demo", demoSchema);
