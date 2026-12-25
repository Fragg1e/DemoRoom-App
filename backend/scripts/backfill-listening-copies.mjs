import "dotenv/config";
import mongoose from "mongoose";
import { lstat } from "node:fs/promises";
import { connectDatabase } from "../dist/config/database.js";
import { DemoVersionModel } from "../dist/models/demoVersionModel.js";
import { createListeningCopy, listeningCopyPath } from "../dist/services/listeningCopy.js";

async function existingFile(path) {
    return lstat(path).catch(error => {
        if (error.code !== "ENOENT") throw error;
    });
}

async function backfill() {
    await connectDatabase();
    let created = 0;
    let existing = 0;
    let failed = 0;

    const versions = DemoVersionModel.find().select("_id audioPath").cursor();
    for await (const version of versions) {
        try {
            const path = listeningCopyPath(version.id);
            const file = await existingFile(path) ?? await existingFile(path.replace(/\.webm$/, ".mp3"));
            if (file) {
                if (!file.isFile() || file.size === 0) throw new Error("Existing copy is not a nonempty file");
                existing++;
                continue;
            }

            await createListeningCopy(version.id, version.audioPath);
            created++;
        } catch (error) {
            failed++;
            console.error(`Could not backfill version ${version.id}: ${error.code ?? error.message}`);
        }
    }

    console.log(`Listening copies created: ${created}, already present: ${existing}, failed: ${failed}`);
    if (failed) process.exitCode = 1;
}

try {
    await backfill();
} catch (error) {
    console.error("Listening-copy backfill stopped:", error.name);
    process.exitCode = 1;
} finally {
    await mongoose.disconnect();
}
