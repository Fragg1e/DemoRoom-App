import { Schema, model } from "mongoose";
import { z } from "zod";

const kinds = ["like", "fire", "applause", "mindBlown"] as const;
export type ReactionKind = typeof kinds[number];

export const reactionSchema = z.object({
    body: z.object({ kind: z.enum(kinds) }).strict()
});

const reaction = new Schema({
    demoId: { type: Schema.Types.ObjectId, ref: "Demo", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: kinds, required: true }
});
reaction.index({ demoId: 1, userId: 1 }, { unique: true });

export const ReactionModel = model("Reaction", reaction);
