import nodemailer from "nodemailer";
import { env } from "../config/env.js";
import { ServiceBusyError } from "../utils/apperrors.js";

const mail = env.mail;
const transport = mail && nodemailer.createTransport({
    host: mail.url.hostname.replace(/^\[|\]$/g, ""),
    port: mail.url.port ? Number(mail.url.port) : mail.url.protocol === "smtps:" ? 465 : 587,
    secure: mail.url.protocol === "smtps:",
    requireTLS: !(process.env.NODE_ENV !== "production" && !mail.url.username && !mail.url.password &&
        ["localhost", "127.0.0.1", "[::1]"].includes(mail.url.hostname)),
    ...(mail.url.username && {
        auth: { user: decodeURIComponent(mail.url.username), pass: decodeURIComponent(mail.url.password) }
    }),
    connectionTimeout: 8000, greetingTimeout: 5000, socketTimeout: 10000
});

let active = 0;

export async function verifyMailConnection() {
    if (!transport) throw new ServiceBusyError("Account email is not configured.");
    await transport.verify();
}

async function send(to: string, subject: string, text: string) {
    if (!mail || !transport || active >= 4) throw new ServiceBusyError("Account email is temporarily unavailable.");
    active++;
    try {
        const result = await transport.sendMail({ from: { name: "DemoRoom", address: mail.from }, to, subject, text });
        if (!result.accepted.length) throw new Error("Recipient was not accepted");
    } catch {
        // Transport errors can contain recipient addresses or server details.
        console.error("Could not deliver account email.");
        throw new ServiceBusyError("Account email is temporarily unavailable.");
    } finally {
        active--;
    }
}

export async function sendVerificationEmail(to: string, code: string) {
    if (!mail) throw new ServiceBusyError("Account email is temporarily unavailable.");
    const url = new URL("/verify-email", mail.origin);
    url.hash = code;
    await send(to, "Verify your DemoRoom email", [
        "Open this link to verify your email address and sign in to DemoRoom.",
        url.href,
        "The link is valid for one hour. Enter the password you chose for this account on the verification page.",
        "If someone used your email for a new account without your permission, you can decline that signup from the same page."
    ].join("\n\n"));
}

export async function sendPasswordRecoveryNotice(to: string) {
    if (!mail) return;
    try {
        await send(to, "Your DemoRoom password was reset", [
            "A saved recovery code was used to reset your DemoRoom password. Previous sessions and Windows sync access have ended.",
            "If you did not make this change, contact the operator through Help and reporting.",
            new URL("/support", mail.origin).href
        ].join("\n\n"));
    } catch (error) {
        if (!(error instanceof ServiceBusyError)) throw error;
    }
}
