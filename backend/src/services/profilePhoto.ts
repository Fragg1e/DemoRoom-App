import type { Response } from "express";
import multer from "multer";
import sharp from "sharp";
import { NotFoundError, ValidationError } from "../utils/apperrors.js";
import { maxUploadSize } from "./releaseArtwork.js";
import { UserModel } from "../models/userModel.js";

export const photoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadSize, files: 1, fields: 0 }
}).single("photo");

export async function normalizePhoto(input?: Buffer) {
    try {
        if (!input) throw new Error("Missing image");
        const image = sharp(input, { limitInputPixels: 16_000_000, failOn: "warning" });
        const { format, pages, width, height } = await image.metadata();
        if (!format || !["jpeg", "png", "webp"].includes(format) ||
            (pages ?? 1) !== 1 || !width || !height || Math.max(width, height) > 6000) {
            throw new Error("Unsupported image");
        }
        // Re-encode without retaining any metadata from the original.
        return await image.autoOrient().resize(192, 192, { fit: "cover" })
            .flatten({ background: "white" }).jpeg({ quality: 87 }).toBuffer();
    } catch {
        throw new ValidationError("Upload a JPEG, PNG or WebP of at most 16 megapixels.", []);
    }
}

export function protectIdentity(res: Response) {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
}

export async function sendProfilePhoto(accountId: string, res: Response) {
    const user = await UserModel.findById(accountId).select("profilePhoto").lean();
    if (!user?.profilePhoto) throw new NotFoundError("Profile picture unavailable");
    // Mongoose's lean query returns BSON Binary for a stored buffer.
    res.type("image/jpeg").send(Buffer.from(user.profilePhoto.buffer));
}
