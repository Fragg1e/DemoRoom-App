import { Schema, model, type Types } from "mongoose";
import { z } from "zod";

const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export const registrationSchema = z.object({
    body: z.object({
        username: z.string().trim().min(1).max(100),
        email: emailSchema,
        password: z.string().min(15).max(256)
    })
});

export const loginSchema = z.object({
    body: z.object({
        email: emailSchema,
        password: z.string().min(1).max(256)
    })
});

export const instrumentsSchema = z.array(z.string().trim().min(1).max(40)).max(20)
    .transform(items => items.filter((item, index) =>
        items.findIndex(other => other.toLowerCase() === item.toLowerCase()) === index));

export const profileSchema = z.object({
    body: z.strictObject({ bio: z.string().trim().max(500), instruments: instrumentsSchema })
});

const userSchema = new Schema<IUser>({
    profilePhoto: { type: Buffer, select: false },
    hasProfilePhoto: { type: Boolean, select: false },
    bio: { type: String, select: false },
    instruments: { type: [String], default: undefined, select: false },
    favouriteBandId: { type: Schema.Types.ObjectId, ref: "Band", default: null },
    username: {
        type: String,
        required: true,
        trim: true
    },
    email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        unique: true
    },
    passwordHash: {
        type: String,
        required: true,
        select: false
    }
}, { timestamps: true });

export interface IUser {
    profilePhoto?: Buffer;
    hasProfilePhoto?: boolean;
    bio?: string;
    instruments?: string[];
    favouriteBandId?: Types.ObjectId | null;
    username: string;
    email: string;
    passwordHash: string;
}

export const UserModel = model<IUser>("User", userSchema);
