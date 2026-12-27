import { Schema, model, type Types } from "mongoose";
import { z } from "zod";

export const versionParamsSchema = z.object({
    params: z.object({
        versionId: z.string().refine((value) => {
            const versionNumber = Number(value);
            return Number.isSafeInteger(versionNumber) && versionNumber >= 1;
        }, "Version number must be a positive integer")
    })
});

export const versionSchema = z.object({
    body: z.object({
        changeNote: z.string().trim().min(1).max(2000)
    })
});

export const audioAlternativeSchema = z.strictObject({
    audioAlternative: z.string().trim().max(8000)
});

const demoVersionSchema = new Schema<IDemoVersion>({
    demoId: {
        type: Schema.Types.ObjectId,
        ref: "Demo",
        required: true
    },
    versionNumber: {
        type: Number,
        required: true,
        min: 1
    },
    audioHash: { type: String, select: false, index: true, sparse: true },
    durationSeconds: { type: Number, min: 0 },
    audioAlternative: { type: String, maxlength: 8000 },
    audioPath: {
        type: String,
        required: true,
        trim: true
    },
    changeNote: {
        type: String,
        required: true,
        trim: true
    }

}, { timestamps: true, autoIndex: false,
    toJSON: { transform(_doc, ret) { delete ret.audioHash; } } });

demoVersionSchema.index(
    { demoId: 1, versionNumber: 1 },
    { unique: true, name: "unique_demo_version_number" }
);

export interface IDemoVersion {
    demoId: Types.ObjectId;
    versionNumber: number;
    audioPath: string;
    audioHash?: string;
    durationSeconds?: number;
    audioAlternative?: string;
    changeNote: string;
}

export const DemoVersionModel = model<IDemoVersion>("DemoVersion", demoVersionSchema);
