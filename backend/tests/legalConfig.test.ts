import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readLegalConfig } from "../src/config/legal.js";

it("loads public notice fields and refuses a file with additional private keys", () => {
    const root = mkdtempSync(join(tmpdir(), "demoroom-legal-"));
    const file = join(root, "notice.json");
    const config = {
        privacy: {
            operator: "Example test operator", contact: "privacy@example.test", effectiveDate: "2026-01-01",
            providersAndLocations: "Isolated fixtures only", retention: "Discarded after testing",
            applicableRights: "Write to the privacy contact"
        },
        copyright: { email: "copyright@example.test" }
    };
    try {
        writeFileSync(file, JSON.stringify(config));
        expect(readLegalConfig(file)).toEqual(config);
        writeFileSync(file, JSON.stringify({ ...config, SMTP_URL: "private test value" }));
        expect(() => readLegalConfig(file)).toThrow(/^LEGAL_CONFIG_FILE must contain a valid public notice configuration\.$/);
    } finally {
        rmSync(file);
        rmdirSync(root);
    }
});
