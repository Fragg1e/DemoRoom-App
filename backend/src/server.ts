import { startCacheCleanup } from "./services/listeningCopy.js";
import "dotenv/config";
import { once } from "node:events";
import { createServer } from "node:http";
import mongoose from "mongoose";
import app from "./app.js";
import { connectDatabase } from "./config/database.js";

const server = createServer(app);
let stopping = false;

async function startServer() {
    await connectDatabase();
    if (stopping) return;

    startCacheCleanup();
    server.listen(3000);
    await once(server, "listening");
    console.log("DemoRoom is running at http://localhost:3000");
}

async function stopServer() {
    if (stopping) return;
    stopping = true;

    await startup;
    try {
        try {
            if (server.listening) {
                await new Promise<void>((resolve, reject) => {
                    server.close(error => error ? reject(error) : resolve());
                });
            }
        } finally {
            await mongoose.disconnect();
        }
        console.log("DemoRoom shutdown complete");
    } catch (error) {
        console.error("Shutdown failed:", error instanceof Error ? error.name : "Unknown error");
        process.exitCode = 1;
    }
}

const startup = startServer().catch(async error => {
    console.error("Startup failed:", error instanceof Error ? error.name : "Unknown error");
    process.exitCode = 1;
    await mongoose.disconnect().catch(() => {
        console.error("MongoDB disconnect failed after startup failure");
    });
});

process.on("SIGTERM", stopServer);
process.on("SIGINT", stopServer);
