import swaggerUi from "swagger-ui-express";
import { openApiDocument } from "./config/openapi.js";
import { ownerSharing, shared, listenerHistory } from "./routes/sharedRoutes.js";
import express from "express";
import demoRoutes from "./routes/demoRoutes.js";
import versionRoutes from "./routes/versionRoutes.js";
import commentRoutes from "./routes/commentRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import "dotenv/config";
import { errorHandler } from "./middleware/errorHandler.js";
import bandRoutes from "./routes/bandRoutes.js";
import cors from "cors";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const app = express();
if (process.env.TRUST_ONE_PROXY === "true") app.set("trust proxy", 1);
const frontend = fileURLToPath(new URL("../../frontend/dist/demoroom-frontend/browser/", import.meta.url));
app.use(express.json());
app.use((_req, res, next) => { res.set("Referrer-Policy", "no-referrer"); next(); });

app.use(cors({ origin: "http://localhost:4200" }));
app.use(["/api/demos", "/api/shared", "/api/users"], (_req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    next();
});
app.get("/healthz", (_req, res) => res.send("DemoRoom server is running"));

app.use("/api/shared", shared);
app.use("/api/demos/:id/sharing", ownerSharing);
app.use("/api/demos/:id/versions", listenerHistory);
app.use("/api/demos", demoRoutes);
app.use("/api/demos/:id/versions/:versionId/comments", commentRoutes);
app.use("/api/demos/:id/versions", versionRoutes);
app.use("/api/users", userRoutes);
app.use("/api/bands", bandRoutes);

app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));

app.get("/openapi.json", (_req, res) => {
    res.json(openApiDocument);
});

if (existsSync(frontend)) {
    app.use(express.static(frontend));
    app.get(["/login", "/register", "/demos/{*path}", "/s/:token"], (_req, res) => {
        res.sendFile("index.html", { root: frontend });
    });
} else {
    app.get("/", (_req, res) => res.send("DemoRoom server is running"));
}

app.use(errorHandler);

export default app;
