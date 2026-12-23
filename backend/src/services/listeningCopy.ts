import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, mkdir, unlink } from "node:fs/promises";
import { createInterface } from "node:readline";
import { relativeAudioPath } from "../utils/audioPaths.js";
import { ValidationError } from "../utils/apperrors.js";

function encodeAudio(args: string[]): Promise<number | undefined> {
    return new Promise((resolve, reject) => {
        const child = spawn("ffmpeg", args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let durationSeconds: number | undefined;
        let stderr = "";
        let processError: Error | undefined;

        const stopOnPipeError = (error: Error) => {
            if (processError) return;
            processError = error;
            child.kill();
        };

        const progress = createInterface({ input: child.stdout, crlfDelay: Infinity });
        progress.on("error", stopOnPipeError);
        progress.on("line", line => {
            // Older FFmpeg reports microseconds under the out_time_ms key.
            const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line);
            if (!match) return;
            const seconds = Number(match[1]) / 1_000_000;
            if (Number.isFinite(seconds) && seconds > 0) durationSeconds = seconds;
        });
        child.stderr.on("error", stopOnPipeError);
        child.stderr.setEncoding("utf8").on("data", chunk => {
            const remaining = 64 * 1024 - stderr.length;
            if (remaining > 0) stderr += chunk.slice(0, remaining);
        });
        child.on("error", error => { processError ??= error; });
        child.once("close", (code, signal) => {
            if (processError) {
                reject(processError);
            } else if (code === 0) {
                resolve(durationSeconds);
            } else if (code !== null &&
                /Invalid data found when processing input|Failed to find two consecutive MPEG audio frames|Error while decoding stream|Header missing/i.test(stderr)) {
                reject(new ValidationError("Please upload a valid MP3 file", []));
            } else {
                reject(new Error(`FFmpeg failed (${signal ?? code}): ${stderr.trim()}`));
            }
        });
    });
}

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
        const durationSeconds = await encodeAudio([
            "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror",
            "-progress", "pipe:1",
            "-f", "mp3", "-i", source, "-map", "0:a:0", "-map_metadata", "-1",
            "-map_chapters", "-1", "-c:a", "libmp3lame", "-ar", "44100", "-b:a", "128k",
            "-id3v2_version", "0", "-write_id3v1", "0", "-f", "mp3", "-n", temporary
        ]);
        // Publish the completed file atomically without overwriting an existing copy.
        await link(temporary, destination);
        return durationSeconds;
    } finally {
        await removeFile(temporary);
    }
}

export async function removeListeningCopy(versionId: string): Promise<void> {
    await removeFile(listeningCopyPath(versionId));
}
