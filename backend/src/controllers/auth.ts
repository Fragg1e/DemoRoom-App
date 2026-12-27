import type { CookieOptions, Request, Response } from "express";
import type { z } from "zod";
import type { loginSchema, registrationSchema } from "../models/userModel.js";
import { AuthService } from "../services/auth.js";
import { UnauthorizedError } from "../utils/apperrors.js";

type LoginBody = z.infer<typeof loginSchema>["body"];
type RegistrationBody = z.infer<typeof registrationSchema>["body"];

const authService = new AuthService();
const refreshCookie = "demoroom_refresh";
const refreshPath = "/api/users";

function isBrowserSession(req: Request) {
    return req.get("X-DemoRoom-Session") === "browser";
}

function readRefreshCookie(req: Request) {
    const prefix = refreshCookie + "=";
    const value = req.get("Cookie")?.split(";").map(cookie => cookie.trim())
        .find(cookie => cookie.startsWith(prefix))?.slice(prefix.length);
    return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

function cookieOptions(req: Request): CookieOptions {
    const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.get("Host") ?? "");
    const localSocket = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
    return { httpOnly: true, sameSite: "strict", secure: req.secure || !localHost || !localSocket, path: refreshPath };
}

export class AuthController {
    register = async (req: Request<{}, unknown, RegistrationBody>, res: Response): Promise<void> => {
        const { username, email, password } = req.body;
        const user = await authService.register(username, email, password);
        res.status("verificationRequired" in user ? 202 : 201).json(user);
    };

    login = async (req: Request<{}, unknown, LoginBody>, res: Response): Promise<void> => {
        const { email, password, rememberMe = false } = req.body;
        const login = await authService.login(email, password);
        if (isBrowserSession(req)) {
            const { refreshToken, cookieExpires, token } = await authService.startBrowserSession(login.token, rememberMe, readRefreshCookie(req));
            res.cookie(refreshCookie, refreshToken, { ...cookieOptions(req), ...(cookieExpires && { expires: cookieExpires }) })
                .status(200).json({ ...login, token, refreshable: true });
            return;
        }
        res.status(200).json(login);
    };

    refresh = async (req: Request, res: Response): Promise<void> => {
        const previous = isBrowserSession(req) && readRefreshCookie(req);
        if (!previous) throw new UnauthorizedError("This session has ended. Log in again.");
        const { refreshToken, cookieExpires, token, user } = await authService.refreshBrowserSession(previous);
        res.cookie(refreshCookie, refreshToken, { ...cookieOptions(req), ...(cookieExpires && { expires: cookieExpires }) })
            .json({ token, user, refreshable: true });
    };

    logout = async (req: Request, res: Response): Promise<void> => {
        if (!isBrowserSession(req)) throw new UnauthorizedError("A browser session is required.");
        const token = req.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
        if (!token) throw new UnauthorizedError("A browser session is required.");
        await authService.revokeBrowserSession(token);
        res.clearCookie(refreshCookie, cookieOptions(req)).sendStatus(204);
    };

    me = async (req: Request, res: Response): Promise<void> => {
        const user = await authService.getCurrentUser(req.user!.sub);
        res.json(user);
    };
}
