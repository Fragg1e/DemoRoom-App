import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { createListeningCopy } from "../src/services/listeningCopy.js";

const { encode } = vi.hoisted(() => ({ encode: vi.fn() }));
vi.mock("node:child_process", () => ({
    spawn: encode,
    execFile: encode
}));
vi.mock("node:fs/promises", () => ({
    link: vi.fn(), mkdir: vi.fn(), unlink: vi.fn()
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
