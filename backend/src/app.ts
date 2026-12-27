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
import { authRequestBudget, loginAttempts, registrationAttempts } from "./middleware/authLimits.js";
import { env } from "./config/env.js";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", env.behindSingleProxy ? 1 : false);
app.use((_req, res, next) => {
    res.set({
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "X-Robots-Tag": "noindex"
    });
    next();
});
app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
});
if (process.env.NODE_ENV !== "production") app.use(cors({ origin: "http://localhost:4200" }));

const credentialAttempts = [
    "/api/users/login", "/api/users/recover", "/api/users/me/password", "/api/users/me/recovery-code",
    "/api/users/me/deletion-request", "/api/users/email-verification/confirm", "/api/users/email-verification/resend",
    "/api/users/email-verification/decline"
];
app.post([...credentialAttempts, "/api/users/register"], authRequestBudget);
app.post("/api/users/session", authRequestBudget);
app.post(credentialAttempts, loginAttempts);
app.post("/api/users/register", (_req, res, next) => {
    if (env.registrationEnabled) return next();
    res.status(403).json({ message: "Account registration is closed." });
}, registrationAttempts);
app.use(express.json());
app.get("/api/support", (_req, res) => {
    res.json({ email: env.supportEmail ?? null });
});
app.get("/api/legal", (_req, res) => {
    res.json({
        privacy: env.legal?.privacy ?? null,
        copyright: env.legal?.copyright ?? (env.supportEmail ? { email: env.supportEmail } : null)
    });
});

app.use("/api/listening-sets", listeningSetRoutes);
app.use("/api/review", reviewRoutes);
app.use("/api/shared", sharedRoutes);
app.use("/api/sync", desktopSync);
app.use("/api/demos", demoRoutes);
app.use("/api/demos/:id/versions", versionRoutes);
app.use("/api/demos/:id/versions/:versionId/comments", commentRoutes);
app.use("/api/users", userRoutes);
app.use("/api/bands", bandRoutes);

if (process.env.NODE_ENV !== "production") {
    app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
    app.get("/openapi.json", (_req, res) => {
        res.json(openApiDocument);
    });
} else {
    app.use(["/api-docs", "/openapi.json"], (_req, res) => { res.sendStatus(404); });
}

app.use("/api", (_req, res) => {
    res.status(404).json({ message: "API route not found" });
});

const browserDir = fileURLToPath(new URL("../../frontend/dist/demoroom-frontend/browser/", import.meta.url));
const indexFile = join(browserDir, "index.html");

if (existsSync(indexFile)) {
    app.use((_req, res, next) => {
        res.set("Content-Security-Policy", [
            "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
            "font-src 'self'", "img-src 'self' blob: data:", "media-src 'self' blob:",
            "connect-src 'self'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"
        ].join("; "));
        next();
    });
    app.use(express.static(browserDir, { index: false, redirect: false }));
    app.get("/{*path}", (req, res, next) => {
        if (!req.accepts("html")) return next();
        res.set("Cache-Control", "no-store");
        res.sendFile("index.html", { root: browserDir });
    });
} else {
    app.get("/", (_req, res) => {
        res.send("DemoRoom server is running");
    });
}

app.use(errorHandler);

export default app;
