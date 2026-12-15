import { Schema, Types, model } from "mongoose";
import { z } from "zod";
import { objectIdSchema } from "../validation/demoSchemas.js";

export const bandParamsSchema = z.object({
    params: z.object({ id: objectIdSchema })
});

export const createBandSchema = z.object({
    body: z.object({
        name: z.string().trim().min(1).max(60)
    })
});

const bandSchema = new Schema<IBand>(
    {
        name: {type: String, required: true, trim: true},
        personal: { type: Boolean, default: false },
        ownerId: {type: Schema.Types.ObjectId, ref: "User", required: true},
        invitationIds: {
            type: [{ type: Schema.Types.ObjectId, ref: "User" }],
            select: false,
            default: undefined
        },
        memberIds: [{type: Schema.Types.ObjectId,ref: "User"}]
    }, 
    { timestamps: true }
);


bandSchema.index(
    { ownerId: 1 },
    { unique: true, partialFilterExpression: { personal: true }, name: "unique_personal_band" }
);

export interface IBand {
    invitationIds?: Types.ObjectId[];
    personal?: boolean;
    name: string;
    ownerId: Types.ObjectId;
    memberIds: Types.ObjectId[];
}
    
export const BandModel = model("Band", bandSchema);