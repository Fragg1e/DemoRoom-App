import { Schema, model, type Types } from "mongoose";
import { z } from "zod";
import { ZxcvbnFactory } from "@zxcvbn-ts/core";
import { adjacencyGraphs, dictionary as common } from "@zxcvbn-ts/language-common";
import { dictionary as english } from "@zxcvbn-ts/language-en";

const emailSchema = z.string().trim().toLowerCase().pipe(z.email());
const passwordStrength = new ZxcvbnFactory({
    graphs: adjacencyGraphs,
    dictionary: { ...common, ...english },
    maxLength: 256
});

export const registrationSchema = z.object({
    body: z.object({
        username: z.string().trim().min(1).max(100),
        email: emailSchema,
        password: z.string().max(256)
            .refine(password => [...password].length >= 12, "Use at least 12 characters.")
    }).superRefine(({ username, email, password }, context) => {
        if ([...password].length < 12 || password.length > 256) return;
        const accountWords = ["DemoRoom", username, ...email.split("@")];
        if (passwordStrength.check(password, accountWords).score < 3) {
            context.addIssue({
                code: "custom",
                path: ["password"],
                message: "Choose a less predictable password. Try several unrelated words or a password manager."
            });
        }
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
