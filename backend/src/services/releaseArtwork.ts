import sharp from "sharp";
import type { CoverCrop } from "../models/release.js";
import { ValidationError } from "../utils/apperrors.js";

export const maxUploadSize = 8 * 1024 * 1024;
const maxPixels = 16_000_000;
const cropEdge = 768;

export async function normalizeArtwork(input: Buffer) {
    try {
        const image = sharp(input, { limitInputPixels: maxPixels, failOn: "warning" });
        const { format, width, height, pages } = await image.metadata();
        if (!format || !["jpeg", "png", "webp"].includes(format) || (pages ?? 1) !== 1
            || !width || !height || Math.min(width, height) < 128 || Math.max(width, height) > 6000) {
            throw new Error("Unsupported artwork");
        }

        // Retain a smaller, metadata-free original for later adjustments.
        return await image.autoOrient().resize(1800, 1800, { fit: "inside", withoutEnlargement: true })
            .flatten({ background: "white" }).jpeg({ quality: 90 }).toBuffer();
    } catch {
        throw new ValidationError("Upload a JPEG, PNG or WebP of at least 128 × 128 pixels and at most 16 megapixels.", []);
    }
}

export async function cropArtwork(source: Buffer, crop: CoverCrop) {
    const image = sharp(source);
    const { width, height } = await image.metadata();
    const size = Math.floor(Math.min(width, height) / crop.zoom);
    return image.extract({
        left: Math.round((width - size) * crop.x),
        top: Math.round((height - size) * crop.y),
        width: size, height: size
    }).resize(cropEdge, cropEdge).jpeg().toBuffer();
}

export async function combineSingleCovers(covers: Buffer[]) {
    if (covers.length === 1) return covers[0];
    const half = cropEdge / 2;
    const tiles = await Promise.all(covers.map(async (cover, index) => {
        const leftColumn = covers.length === 4 ? index % 2 === 0 : index === 0;
        const tall = covers.length === 2 || (covers.length === 3 && index === 0);
        const left = leftColumn ? 0 : half;
        const top = !tall && index >= 2 ? half : 0;
        const input = await sharp(cover).resize(half, tall ? cropEdge : half, { fit: "cover" }).toBuffer();
        return { input, left, top };
    }));
    return sharp({ create: { width: cropEdge, height: cropEdge, channels: 3, background: "#201f22" } })
        .composite(tiles).jpeg().toBuffer();
}
