import { EventEmitter } from "node:events";
import { link, unlink, readdir, lstat } from "node:fs/promises";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { createListeningCopy, ensureListeningCopy, expireListeningCopies } from "../src/services/listeningCopy.js";

const { encode } = vi.hoisted(() => ({ encode: vi.fn() }));
vi.mock("node:child_process", () => ({
    spawn: encode,
    execFile: encode
}));
vi.mock("node:fs/promises", () => ({
    lstat: vi.fn(), readdir: vi.fn(), link: vi.fn(), mkdir: vi.fn(), unlink: vi.fn()
}));

it("uses progress supported by older FFmpeg and reads the final timestamp", async () => {
    encode.mockImplementation((_file, options, _settings, callback) => {
        const process = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
        queueMicrotask(() => {
            if (options.includes("-stats_period")) {
                const error = Object.assign(new Error("Unrecognized option 'stats_period'"), { code: 1 });
                callback?.(error);
                process.stderr.end(error.message);
                process.stdout.end();
                process.emit("close", 1, null);
                return;
            }
            process.stdout.write("out_time_ms=12");
            process.stdout.end("750000\r\nprogress=end\r\n");
            process.stderr.end();
            process.emit("close", 0, null);
        });
        return process;
    });

    await expect(createListeningCopy("507f1f77bcf86cd799439011", "recordings/sample.mp3")).resolves.toBe(12.75);
});

it.each(["stdout", "stderr"] as const)("waits for FFmpeg to close after %s fails", async stream => {
    vi.mocked(link).mockClear();
    vi.mocked(unlink).mockClear();
    const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn()
    });
    let started!: () => void;
    const spawning = new Promise<void>(resolve => { started = resolve; });
    encode.mockImplementation(() => {
        started();
        return child;
    });
    const error = new Error("Pipe failed");
    const result = createListeningCopy("507f1f77bcf86cd799439011", "recordings/sample.mp3");
    const completed = vi.fn();
    void result.then(completed, completed);
    await spawning;
    try {
        expect(() => child[stream].emit("error", error)).not.toThrow();
        const other = stream === "stdout" ? child.stderr : child.stdout;
        other.emit("error", new Error("Secondary pipe failure"));
        expect(child.kill).toHaveBeenCalledOnce();
        await Promise.resolve();
        expect(completed).not.toHaveBeenCalled();
        expect(unlink).not.toHaveBeenCalled();
    } finally {
        child.stdout.end();
        child.stderr.end();
        child.emit("close", null, "SIGTERM");
    }
    await expect(result).rejects.toBe(error);
    expect(unlink).toHaveBeenCalledOnce();
    expect(link).not.toHaveBeenCalled();
});

it("expires only inactive WebM copies and leaves legacy and temporary files alone", async () => {
    const id = "507f1f77bcf86cd799439011";
    const recent = "507f1f77bcf86cd799439012";
    vi.mocked(unlink).mockClear();
    vi.mocked(readdir).mockResolvedValueOnce([id + ".webm", recent + ".webm", id + ".mp3", ".tmp"] as any);
    vi.mocked(lstat).mockResolvedValueOnce({ isFile: () => true, mtimeMs: 0 } as any)
        .mockResolvedValueOnce({ isFile: () => true, mtimeMs: Date.now() } as any);
    await expireListeningCopies();
    expect(unlink).toHaveBeenCalledExactlyOnceWith("listening-copies/" + id + ".webm");
});

it("clears failed jobs so later playback can retry", async () => {
    const id = "507f1f77bcf86cd799439011";
    vi.mocked(lstat).mockRejectedValueOnce(new Error("disk offline"))
        .mockRejectedValueOnce({ code: "ENOENT" })
        .mockResolvedValueOnce({ isFile: () => true, size: 12 } as any);
    await expect(ensureListeningCopy(id)).rejects.toThrow("disk offline");
    await expect(ensureListeningCopy(id)).resolves.toBe("listening-copies/" + id + ".mp3");
});
