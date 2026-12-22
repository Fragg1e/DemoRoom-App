import { Schema, model } from "mongoose";
import { z } from "zod";

export const metadata = z.strictObject({
    type: z.enum(["Single", "EP", "Album"]).default("Single"),
    title: z.string().trim().max(160).default(""),
    artist: z.string().trim().max(160).default(""),
    releaseDate: z.union([z.literal(""), z.iso.date()]).default("")
});

const release = new Schema({
    bandId: { type: Schema.Types.ObjectId, required: true },
    creatorId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, required: true },
    title: String,
    artist: String,
    releaseDate: String
}, { timestamps: true });

release.index({ bandId: 1, updatedAt: -1 });
export const Release = model("Release", release);
