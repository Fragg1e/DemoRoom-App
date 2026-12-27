import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, mkdir, unlink, lstat, readdir, utimes } from "node:fs/promises";
import { createInterface } from "node:readline";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { relativeAudioPath } from "../utils/audioPaths.js";
import { ServiceBusyError, ValidationError } from "../utils/apperrors.js";

let activeEncodes = 0;

async function encodeAudio(args: string[]): Promise<number | undefined> {
    if (activeEncodes >= 4) throw new ServiceBusyError("Audio processing is busy. Try again shortly.");
    activeEncodes++;
    try {
        return await runEncoder(args);
    } finally {
        activeEncodes--;
    }
}

function runEncoder(args: string[]): Promise<number | undefined> {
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
        const timeout = setTimeout(() => {
            processError ??= new ServiceBusyError("Audio processing timed out.");
            child.kill("SIGKILL");
        }, 120_000);
        timeout.unref();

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
            clearTimeout(timeout);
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
    return `listening-copies/${versionId}.webm`;
}

async function removeFile(path: string) {
    try {
        await unlink(path);
    } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code !== "ENOENT") console.error("Listening copy cleanup failed:", code);
    }
}

function inputArgs(source: string) {
    return [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror",
        "-progress", "pipe:1", "-protocol_whitelist", "file", "-threads", "1", "-f", "mp3", "-i", source,
        "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1"
    ];
}

export async function validateRecording(source: string) {
    const duration = await encodeAudio([...inputArgs(source), "-f", "null", "-"]);
    if (!duration) throw new ValidationError("Please upload a valid MP3 file", []);
    return duration;
}

export async function createListeningCopy(versionId: string, audioPath: string): Promise<number | undefined> {
    const source = relativeAudioPath(audioPath);
    if (!source) throw new Error("Invalid recording path");

    const destination = listeningCopyPath(versionId);
    const temporary = `listening-copies/.${randomUUID()}.tmp`;
    await mkdir("listening-copies", { recursive: true });

    try {
        const durationSeconds = await encodeAudio([
            ...inputArgs(source), "-threads", "1", "-c:a", "libopus", "-b:a", "96k", "-vbr", "on",
            "-f", "webm", "-n", temporary
        ]);
        // Publish the completed file atomically without overwriting an existing copy.
        await link(temporary, destination);
        return durationSeconds;
    } finally {
        await removeFile(temporary);
    }
}

export async function removeListeningCopy(versionId: string): Promise<void> {
    await pending.get(versionId)?.catch(() => undefined);
    const file = listeningCopyPath(versionId);
    await removeFile(file);
    await removeFile(file.replace(/\.webm$/, ".mp3"));
}

const pending = new Map<string, Promise<string>>();

async function cachedCopy(versionId: string) {
    const file = listeningCopyPath(versionId);
    for (const candidate of [file, file.replace(/\.webm$/, ".mp3")]) {
        try {
            const info = await lstat(candidate);
            if (!info.isFile() || !info.size) throw new Error("Invalid listening copy");
            if (candidate === file) {
                const now = new Date();
                await utimes(file, now, now);
            }
            return candidate;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
    }
    const version = await DemoVersionModel.findById(versionId).select("audioPath").lean();
    if (!version) throw new Error("Recording unavailable");
    await createListeningCopy(versionId, version.audioPath);
    return file;
}

export function ensureListeningCopy(versionId: string) {
    const existing = pending.get(versionId);
    if (existing) return existing;
    const job = cachedCopy(versionId).finally(() => pending.delete(versionId));
    pending.set(versionId, job);
    return job;
}

const day = 86_400_000;

export async function expireListeningCopies(now = Date.now()) {
    // Only expire regenerable Opus files. Some legacy MP3s may lack a usable original.
    const files = await readdir("listening-copies").catch(error => {
        if (error.code === "ENOENT") return [];
        throw error;
    });
    for (const file of files) {
        const id = /^([a-f0-9]{24})\.webm$/.exec(file)?.[1];
        if (!id || pending.has(id)) continue;
        const path = listeningCopyPath(id);
        const info = await lstat(path).catch(error => {
            if (error.code !== "ENOENT") throw error;
        });
        if (info?.isFile() && info.mtimeMs < now - 30 * day && !pending.has(id)) await removeFile(path);
    }
}

export function startCacheCleanup() {
    const sweep = () => expireListeningCopies().catch(error => console.error("Cache cleanup failed:", error.code));
    void sweep();
    setInterval(sweep, day).unref();
}
