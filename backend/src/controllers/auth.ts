import type { Request, Response } from "express";
import type { z } from "zod";
import type { loginSchema, registrationSchema } from "../models/userModel.js";
import { UnauthorizedError } from "../utils/apperrors.js";
import { AuthService } from "../services/auth.js";

type LoginBody = z.infer<typeof loginSchema>["body"];
type RegistrationBody = z.infer<typeof registrationSchema>["body"];

const authService = new AuthService();

const cookie = {
    httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "lax", path: "/api/users"
} as const;

export class AuthController {
    register = async (req: Request<{}, unknown, RegistrationBody>, res: Response): Promise<void> => {
        const { username, email, password } = req.body;
        const user = await authService.register(username, email, password);
        res.status(201).json(user);
    };

    login = async (req: Request<{}, unknown, LoginBody>, res: Response): Promise<void> => {
        const { email, password } = req.body;
        const login = await authService.login(email, password);
        res.cookie("demoroom_session", login.token, cookie).status(200).json(login);
    };

    session = async (req: Request, res: Response): Promise<void> => {
        const token = req.get("Cookie")?.match(/(?:^|;\s*)demoroom_session=([A-Za-z0-9._-]+)(?=;|$)/)?.[1];
        if (!token) throw new UnauthorizedError("Sign in required");
        let userId: string;
        try {
            userId = authService.verifyToken(token).sub;
        } catch {
            throw new UnauthorizedError("Sign in required");
        }
        res.json({ token, user: await authService.getCurrentUser(userId) });
    };

    logout = (_req: Request, res: Response): void => {
        res.clearCookie("demoroom_session", cookie).sendStatus(204);
    };

    me = async (req: Request, res: Response): Promise<void> => {
        const user = await authService.getCurrentUser(req.user!.sub);
        res.json(user);
    };
}
