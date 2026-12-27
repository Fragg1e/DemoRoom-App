import { rateLimit } from "express-rate-limit";

const minute = 60_000;
const message = { message: "Too many account requests. Try again later." };
const headers = { standardHeaders: "draft-8", legacyHeaders: false } as const;

// Bound total work and the number of addresses stored by the per-client limiters.
export const authRequestBudget = rateLimit({
    windowMs: minute, limit: 300, keyGenerator: () => "account-requests",
    identifier: "account-requests", message, ...headers
});

export const loginAttempts = rateLimit({
    windowMs: minute, limit: 25, identifier: "login", message, ...headers
});

export const registrationAttempts = rateLimit({
    windowMs: 10 * minute, limit: 8, identifier: "registration", message, ...headers
});
