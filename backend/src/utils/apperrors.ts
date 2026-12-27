import type { ZodIssue } from "zod";

export class ValidationError extends Error {
    constructor(message: string, readonly issues: ZodIssue[]) {
        super(message);
    }
}

export class NotFoundError extends Error {}

export class UnauthorizedError extends Error {}

export class ForbiddenError extends Error {}

export class ConflictError extends Error {}

export class ServiceBusyError extends Error {}

export class EmailVerificationRequiredError extends Error {}
