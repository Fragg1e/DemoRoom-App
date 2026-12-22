import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, mkdir, unlink } from "node:fs/promises";
import { promisify } from "node:util";
import { relativeAudioPath } from "../utils/audioPaths.js";
import { ValidationError } from "../utils/apperrors.js";

const runFfmpeg = promisify(execFile);

export function listeningCopyPath(versionId: string): string {
    if (!/^[\da-f]{24}$/i.test(versionId)) throw new Error("Invalid version ID");
    return `listening-copies/${versionId}.mp3`;
}

async function removeFile(path: string) {
    try {
        await unlink(path);
    } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code !== "ENOENT") console.error("Listening copy cleanup failed:", code);
    }
}

export async function createListeningCopy(versionId: string, audioPath: string): Promise<number | undefined> {
    const source = relativeAudioPath(audioPath);
    if (!source) throw new Error("Invalid recording path");

    const destination = listeningCopyPath(versionId);
    const temporary = `listening-copies/.${randomUUID()}.tmp`;
    await mkdir("listening-copies", { recursive: true });

    try {
        // Keep progress output small. The final update reports the encoded audio time.
        const { stdout } = await runFfmpeg("ffmpeg", [
            "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror",
            "-progress", "pipe:1", "-stats_period", "86400",
            "-f", "mp3", "-i", source, "-map", "0:a:0", "-map_metadata", "-1",
            "-map_chapters", "-1", "-c:a", "libmp3lame", "-ar", "44100", "-b:a", "128k",
            "-id3v2_version", "0", "-write_id3v1", "0", "-f", "mp3", "-n", temporary
        ], { windowsHide: true }).catch(error => {
            // Only explicit input/decoder errors are attributable to the upload.
            if (typeof error.code === "number" &&
                /Invalid data found when processing input|Failed to find two consecutive MPEG audio frames|Error while decoding stream|Header missing/i.test(error.stderr)) {
                throw new ValidationError("Please upload a valid MP3 file", []);
            }
            throw error;
        });
        // Publish the completed file atomically without overwriting an existing copy.
        await link(temporary, destination);
        const finalTime = [...stdout.matchAll(/^out_time_us=(\d+)\r?$/gm)].at(-1)?.[1];
        const seconds = Number(finalTime) / 1_000_000;
        return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
    } finally {
        await removeFile(temporary);
    }
}

export async function removeListeningCopy(versionId: string): Promise<void> {
    await removeFile(listeningCopyPath(versionId));
}
