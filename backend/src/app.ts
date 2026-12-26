import desktopSync from "./routes/desktopSync.js";
import swaggerUi from "swagger-ui-express";
import { openApiDocument } from "./config/openapi.js";
import express from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import demoRoutes from "./routes/demoRoutes.js";
import versionRoutes from "./routes/versionRoutes.js";
import commentRoutes from "./routes/commentRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import "dotenv/config";
import { errorHandler } from "./middleware/errorHandler.js";
import bandRoutes from "./routes/bandRoutes.js";
import listeningSetRoutes from "./routes/listeningSetRoutes.js";
import reviewRoutes from "./routes/reviewRoutes.js";
import sharedRoutes from "./routes/sharedRoutes.js";
import cors from "cors";

const app = express();
app.use(express.json());

app.use(cors({ origin: "http://localhost:4200" }));

app.use("/api/listening-sets", listeningSetRoutes);
app.use("/api/review", reviewRoutes);
app.use("/api/shared", sharedRoutes);
app.use("/api/sync", desktopSync);
app.use("/api/demos", demoRoutes);
app.use("/api/demos/:id/versions", versionRoutes);
app.use("/api/demos/:id/versions/:versionId/comments", commentRoutes);
app.use("/api/users", userRoutes);
app.use("/api/bands", bandRoutes);

app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));

app.get("/openapi.json", (_req, res) => {
    res.json(openApiDocument);
});

app.use("/api", (_req, res) => {
    res.status(404).json({ message: "API route not found" });
});

const browserDir = fileURLToPath(new URL("../../frontend/dist/demoroom-frontend/browser/", import.meta.url));
const indexFile = join(browserDir, "index.html");

if (existsSync(indexFile)) {
    app.use(express.static(browserDir, { index: false }));
    app.get("/{*path}", (req, res, next) => {
        if (!req.accepts("html")) return next();
        res.set({ "Cache-Control": "no-cache", "Referrer-Policy": "no-referrer" });
        res.sendFile("index.html", { root: browserDir });
    });
} else {
    app.get("/", (_req, res) => {
        res.send("DemoRoom server is running");
    });
}

app.use(errorHandler);

export default app;
