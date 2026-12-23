import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { listeningCopyPath, relativeAudioPath } from "../utils/audioPaths.js";
import { NotFoundError } from "../utils/apperrors.js";

import { AudioCleanupModel } from "../models/audioCleanupModel.js";

const encode = promisify(execFile);
const pending = new Map<string, Promise<string>>();

async function createCopy(id: string, original: string, output: string) {
    const staged = `uploads/${randomUUID()}.mp3`;
    const tmp = resolve(staged);
    const cleanup = await AudioCleanupModel.create({
        path: staged, availableAt: new Date(Date.now() + 10 * 60_000)
    });
    try {
        await mkdir(resolve("uploads"), { recursive: true });
        await encode(process.env.FFMPEG_PATH || "ffmpeg", [
            "-nostdin", "-v", "error", "-i", resolve(original), "-map", "0:a:0",
            "-map_metadata", "-1", "-map_chapters", "-1", "-c:a", "libmp3lame",
            "-ac", "1", "-ar", "32000", "-b:a", "64k", "-f", "mp3", tmp
        ], { timeout: 120_000, windowsHide: true });
        await rename(tmp, output);
        if (!await DemoVersionModel.exists({ _id: id })) {
            await rm(output, { force: true });
            throw new NotFoundError("Recording unavailable");
        }
        return output;
    } finally {
        await rm(tmp, { force: true });
        await cleanup.deleteOne().catch(() => undefined);
    }
}

export async function listeningCopy(id: string, audioPath: string) {
    const original = relativeAudioPath(audioPath);
    if (!original) throw new NotFoundError("Recording unavailable");
    const output = resolve(listeningCopyPath(id));
    try {
        await access(output);
        return output;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    let job = pending.get(id);
    if (!job) {
        if (pending.size >= 2) throw Object.assign(new Error("Audio is busy. Try again."), { status: 503 });
        job = createCopy(id, original, output).finally(() => pending.delete(id));
        pending.set(id, job);
    }
    return job;
}
