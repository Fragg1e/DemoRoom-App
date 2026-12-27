import { readFileSync } from "node:fs";
import { z } from "zod";

const text = z.string().trim().min(1).max(4000);
const legalConfig = z.strictObject({
    privacy: z.strictObject({
        operator: z.string().trim().min(1).max(200),
        contact: z.email(),
        effectiveDate: z.iso.date(),
        providersAndLocations: text,
        retention: text,
        applicableRights: text
    }),
    copyright: z.strictObject({
        email: z.email(),
        designatedAgent: z.strictObject({
            name: z.string().trim().min(1).max(200),
            address: z.string().trim().min(1).max(500),
            phone: z.string().trim().min(1).max(60)
        }).optional()
    }).optional()
});

export function readLegalConfig(file: string | undefined) {
    if (!file) return undefined;
    try {
        return legalConfig.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
        // The entire file is public once validated. Keep contents and paths out of startup errors.
        throw new Error("LEGAL_CONFIG_FILE must contain a valid public notice configuration.");
    }
}
