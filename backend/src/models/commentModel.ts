import { Schema, model, type Types } from "mongoose";
import { z } from "zod";

const text = z.string().trim().min(1).max(5000);

export const createCommentSchema = z.object({
    body: z.object({ text, atSeconds: z.number().int().min(0).max(86400).optional(), parentId: z.string().regex(/^[a-f\d]{24}$/i).optional() }).strict()
});
export const editCommentSchema = z.object({ body: z.object({ text }).strict() });
export const commentReactionSchema = z.object({
    body: z.object({
        emoji: z.string().max(40).regex(/^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u)
    }).strict()
});

interface CommentReaction {
    userId: Types.ObjectId;
    emoji: string;
}

const reactionSchema = new Schema<CommentReaction>({
    userId: { type: Schema.Types.ObjectId, required: true },
    emoji: { type: String, required: true }
}, { _id: false });

const commentSchema = new Schema<IComment>({
    audience: { type: String, enum: ["band", "listeners"], default: "band" },
    versionId: { type: Schema.Types.ObjectId, ref: "DemoVersion", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true, trim: true },
    parentId: { type: Schema.Types.ObjectId, ref: "Comment" },
    atSeconds: { type: Number, min: 0, max: 86400 },
    editedAt: Date,
    deletedAt: Date,
    reactionUsers: { type: [reactionSchema], default: undefined }
}, { timestamps: true });

export interface IComment {
    audience: "band" | "listeners";
    createdAt: Date;
    versionId: Types.ObjectId;
    userId: Types.ObjectId;
    text: string;
    parentId?: Types.ObjectId;
    atSeconds?: number;
    editedAt?: Date;
    deletedAt?: Date;
    reactionUsers?: CommentReaction[];
}

commentSchema.index({ versionId: 1, createdAt: 1, _id: 1 });
export const CommentModel = model<IComment>("Comment", commentSchema);
