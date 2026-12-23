import { parseFile } from "music-metadata";
import { ValidationError } from "./apperrors.js";

export async function validateMp3(path: string): Promise<void> {
    const metadata = await parseFile(path, { duration: true, skipCovers: true }).catch(() => undefined);
    const format = metadata?.format;
    if (!format?.codec?.match(/^MPEG (?:1|2|2\.5) Layer 3$/) ||
        !format.duration || !Number.isFinite(format.duration)) {
        throw new ValidationError("The recording must contain valid MP3 audio", []);
    }
}
