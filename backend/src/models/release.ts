import { Schema, model } from "mongoose";
import { z } from "zod";
import { objectIdSchema } from "../validation/demoSchemas.js";

const trackId = objectIdSchema.transform(id => id.toLowerCase());
const track = z.strictObject({
    title: z.string().trim().min(1).max(200),
    demoId: trackId.optional(),
    versionId: trackId.optional()
}).refine(value => !value.versionId || !!value.demoId, "A mix needs a source demo");

export const cropSchema = z.strictObject({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    zoom: z.number().min(1).max(3)
});

export const metadata = z.strictObject({
    type: z.enum(["Single", "EP", "Album"]).default("Single"),
    title: z.string().trim().max(160).default(""),
    artist: z.string().trim().max(160).default(""),
    releaseDate: z.union([z.literal(""), z.iso.date()]).default(""),
    revision: z.number().int().nonnegative().optional(),
    destinationBandId: trackId.optional(),
    tracks: z.array(track).max(100).optional(),
    crop: cropSchema.nullable().optional()
});

export type ReleaseTrack = z.infer<typeof track>;
export type CoverCrop = z.infer<typeof cropSchema>;

const trackSchema = new Schema<ReleaseTrack>({
    title: String,
    demoId: String,
    versionId: String
}, { _id: false });

const release = new Schema({
    bandId: { type: Schema.Types.ObjectId, required: true },
    creatorId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, required: true },
    title: String,
    artist: String,
    releaseDate: String,
    tracks: [trackSchema],
    crop: { type: new Schema<CoverCrop>({ x: Number, y: Number, zoom: Number }, { _id: false }) },
    cover: { type: Buffer, select: false },
    coverSource: { type: Buffer, select: false }
}, { timestamps: true, optimisticConcurrency: true });

release.index({ bandId: 1, updatedAt: -1 });
export const Release = model("Release", release);
