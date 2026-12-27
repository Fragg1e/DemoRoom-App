import * as argon2 from "argon2";
import { ServiceBusyError } from "../utils/apperrors.js";

let activePasswordJobs = 0;

async function runPasswordJob<T>(work: () => Promise<T>): Promise<T> {
    if (activePasswordJobs >= 4) {
        throw new ServiceBusyError("Account service is busy. Try again shortly.");
    }
    activePasswordJobs++;
    try {
        return await work();
    } finally {
        activePasswordJobs--;
    }
}

export class PasswordService {
    //hashes a password using the argon2 algorithm
    async hashPassword(password: string): Promise<string> {
        return runPasswordJob(() => argon2.hash(password, {
            type: argon2.argon2id
        }));
    }

    //verifies a password against a hashed password using the argon2 algorithm
    async verifyPassword(
        passwordHash: string,
        password: string
    ): Promise<boolean> {
        return runPasswordJob(() => argon2.verify(passwordHash, password));
    }
}
