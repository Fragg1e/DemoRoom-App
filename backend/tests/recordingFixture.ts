import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, unlink } from "node:fs/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function makeTestRecording() {
    const file = `recordings/test-${randomUUID()}.mp3`;
    await mkdir("recordings", { recursive: true });
    try {
        await exec("ffmpeg", [
            "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5",
            "-c:a", "libmp3lame", "-metadata", "title=Integration fixture", "-n", file
        ]);
        return file;
    } catch (error) {
        await removeTestRecording(file);
        throw error;
    }
}

export async function removeTestRecording(file: string | undefined) {
    if (!file) return;
    await unlink(file).catch(error => {
        if (error.code !== "ENOENT") throw error;
    });
}
