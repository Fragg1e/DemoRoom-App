import "dotenv/config";
import { z } from "zod";
import { readLegalConfig } from "./legal.js";

const optional = <T extends z.ZodType>(schema: T) =>
    z.preprocess(value => value === "" ? undefined : value, schema.optional());

//creates schema for env vars 
const envSchema = z.object({
    JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
    JWT_EXPIRES_IN: z.string().regex(/^[1-9]\d*[smhd]$/).default("15m"),
    TRUST_SINGLE_PROXY: z.enum(["true", "false"]).default("false"),
    REGISTRATION_ENABLED: z.enum(["true", "false"]).default("true"),
    SUPPORT_EMAIL: optional(z.email()),
    EMAIL_VERIFICATION_REQUIRED: z.enum(["true", "false"]).default(process.env.NODE_ENV === "production" ? "true" : "false"),
    PUBLIC_ORIGIN: optional(z.url().transform(value => new URL(value)).refine(url =>
        ["http:", "https:"].includes(url.protocol) && url.pathname === "/" &&
        !url.username && !url.password && !url.search && !url.hash, "Enter a web origin without a path")),
    SMTP_URL: optional(z.url().transform(value => new URL(value)).refine(url =>
        ["smtp:", "smtps:"].includes(url.protocol) && !!url.hostname &&
        (!url.pathname || url.pathname === "/") && !url.search && !url.hash, "Enter an SMTP connection URL")),
    SMTP_FROM: optional(z.email())
}).superRefine((config, context) => {
    if (config.EMAIL_VERIFICATION_REQUIRED === "true" || config.SMTP_URL || config.SMTP_FROM) {
        for (const field of ["SMTP_URL", "SMTP_FROM", "PUBLIC_ORIGIN"] as const) {
            if (!config[field]) context.addIssue({ code: "custom", path: [field], message: "Required for account email" });
        }
        const origin = config.PUBLIC_ORIGIN;
        if (origin && origin.protocol !== "https:" && (
            process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)
        )) context.addIssue({ code: "custom", path: ["PUBLIC_ORIGIN"], message: "Use HTTPS for hosted account email" });
    }
});

//validates them
const result = envSchema.safeParse(process.env);

if (!result.success) {
    throw new Error(z.prettifyError(result.error));
}

const config = result.data;
export const env = {
    jwtSecret: result.data.JWT_SECRET,
    jwtExpiresIn: result.data.JWT_EXPIRES_IN,
    behindSingleProxy: result.data.TRUST_SINGLE_PROXY === "true",
    registrationEnabled: result.data.REGISTRATION_ENABLED === "true",
    supportEmail: result.data.SUPPORT_EMAIL,
    legal: readLegalConfig(process.env.LEGAL_CONFIG_FILE),
    emailVerificationRequired: config.EMAIL_VERIFICATION_REQUIRED === "true",
    mail: config.SMTP_URL && config.SMTP_FROM && config.PUBLIC_ORIGIN
        ? { url: config.SMTP_URL, from: config.SMTP_FROM, origin: config.PUBLIC_ORIGIN.origin }
        : undefined
};
