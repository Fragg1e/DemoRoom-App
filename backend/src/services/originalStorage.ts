import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { constants, copyFile, link, rename, stat, unlink } from "node:fs/promises";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { relativeAudioPath } from "../utils/audioPaths.js";

async function digest(path: string) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest("hex");
}

function cannotLink(error: unknown) {
    return ["EXDEV", "EPERM", "ENOTSUP", "EMLINK", "ENOSYS"].includes((error as NodeJS.ErrnoException).code ?? "");
}

export async function restoreOriginal(source: string, destination: string) {
    try {
        await link(source, destination);
    } catch (error) {
        if (!cannotLink(error)) throw error;
        await copyFile(source, destination, constants.COPYFILE_EXCL);
    }
}

async function reuseOriginal(path: string, audioHash: string) {
    const match = await DemoVersionModel.findOne({ audioHash }).select("audioPath").lean();
    const source = match && relativeAudioPath(match.audioPath);
    if (!source || source === path) return;
    const temporary = "uploads/." + randomUUID() + ".tmp";
    try {
        await link(source, temporary);
    } catch (error) {
        // The source may have been deleted after lookup. Keep the fresh upload.
        if (cannotLink(error) || (error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
    }
    try {
        const [existing, incoming] = await Promise.all([stat(temporary, { bigint: true }), stat(path, { bigint: true })]);
        if (existing.ino === incoming.ino && existing.dev === incoming.dev) return;
        // Verify the actual linked file in case a backup was restored incorrectly.
        if (await digest(temporary) === audioHash) await rename(temporary, path);
    } finally {
        await unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error; });
    }
}

// Serialize identical uploads through commit on the single application host.
// Each version owns one immutable directory entry. Unlinking never needs a DB refcount.
const publishing = new Map<string, Promise<void>>();

export async function publishOriginal<T>(path: string, publish: (hash?: string) => Promise<T>): Promise<T> {
    if (!path.startsWith("uploads/")) return publish();
    const hash = await digest(path);
    while (publishing.has(hash)) await publishing.get(hash);
    let release!: () => void;
    publishing.set(hash, new Promise(resolve => { release = resolve; }));
    try {
        await reuseOriginal(path, hash);
        return await publish(hash);
    } finally {
        publishing.delete(hash);
        release();
    }
}
