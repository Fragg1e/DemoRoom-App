import { verifyMailConnection } from "../dist/services/accountMail.js";

try {
    await verifyMailConnection();
    console.log("Account SMTP connection verified. No message was sent.");
} catch (error) {
    console.error("Could not verify the account SMTP connection. Check the host, TLS and credentials.", error.name);
    process.exitCode = 1;
}
