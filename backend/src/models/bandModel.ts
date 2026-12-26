import { Schema, Types, model } from "mongoose";
import { instrumentsSchema } from "./userModel.js";
import { z } from "zod";
import { objectIdSchema } from "../validation/demoSchemas.js";

export const bandParamsSchema = z.object({
    params: z.object({ id: objectIdSchema })
});

export const parts = instrumentsSchema.refine(items => items.length > 0);
export interface Membership {
    instruments: string[];
    shareMembership?: boolean;
    shareProfile?: boolean;
}

export const createBandSchema = z.object({
    body: z.object({
        instruments: parts,
        name: z.string().trim().min(1).max(60)
    })
});

const bandSchema = new Schema<IBand>(
    {
        name: {type: String, required: true, trim: true},
        lineup: { type: Map, select: false, default: undefined, of: new Schema({
            instruments: [String], shareMembership: Boolean, shareProfile: Boolean
        }, { _id: false }) },
        personal: { type: Boolean, default: false },
        ownerId: {type: Schema.Types.ObjectId, ref: "User", required: true},
        invitationIds: {
            type: [{ type: Schema.Types.ObjectId, ref: "User" }],
            select: false,
            default: undefined
        },
        inviteLink: {
            type: new Schema({ digest: { type: String, required: true }, expiresAt: { type: Date, required: true } }, { _id: false }),
            select: false,
            default: undefined
        },
        memberIds: [{type: Schema.Types.ObjectId,ref: "User"}]
    }, 
    { timestamps: true }
);
bandSchema.index({ "inviteLink.digest": 1 }, { sparse: true });
bandSchema.index({ memberIds: 1 });


bandSchema.index(
    { ownerId: 1 },
    { unique: true, partialFilterExpression: { personal: true }, name: "unique_personal_band" }
);

export interface IBand {
    invitationIds?: Types.ObjectId[];
    inviteLink?: { digest: string; expiresAt: Date };
    lineup?: Map<string, Membership>;
    personal?: boolean;
    name: string;
    ownerId: Types.ObjectId;
    memberIds: Types.ObjectId[];
}
    
export const BandModel = model("Band", bandSchema);
