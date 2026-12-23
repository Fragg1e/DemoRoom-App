import "dotenv/config";
import app from "./app.js";
import { connectDatabase } from "./config/database.js";
import { DemoService } from "./services/demoService.js";

const demos = new DemoService();

async function cleanDeletedAudio() {
    try {
        await demos.cleanDeletedAudio();
    } catch (error) {
        console.error("Could not process audio cleanup queue", error instanceof Error ? error.name : "");
    } finally {
        setTimeout(() => void cleanDeletedAudio(), 30_000).unref();
    }
}

//starts the server and connects to the database
async function startServer() {
    try {
        await connectDatabase();
        void cleanDeletedAudio();
        app.listen(3000, () => {
            console.log("DemoRoom is running at http://localhost:3000");
        });
    } catch (error) {
        console.error("Startup failed:", error instanceof Error && error.message.startsWith("DemoRoom requires")
            ? error.message
            : error instanceof Error ? error.name : "Unknown error");
        process.exitCode = 1;
    }
}

startServer();
