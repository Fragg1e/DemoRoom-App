import "dotenv/config";
import mongoose from "mongoose";
import { UserModel } from "../dist/models/userModel.js";
import { DemoModel } from "../dist/models/demoModel.js";
import { readFileSync } from "node:fs";

const [kind, action, id, ...extra] = process.argv.slice(2);
const uri = process.env.MONGODB_URI;
const account = kind === "account" && ["suspend", "restore"].includes(action);
const recording = kind === "recording" && ["withdraw", "restore"].includes(action);
const locate = kind === "recording" && action === "locate";
const deletionQueue = kind === "deletion" && action === "list";
const validId = id => /^[a-f0-9]{24}$/i.test(id ?? "");

async function locateRecordings(reference) {
    let path = reference;
    if (reference.startsWith("http://") || reference.startsWith("https://")) {
        const url = new URL(reference);
        const origin = process.env.PUBLIC_ORIGIN;
        if (!origin || new URL(origin).origin !== url.origin || url.search || url.hash || url.username || url.password) return [];
        path = url.pathname;
    }

    let filter;
    if (validId(path)) {
        filter = { _id: path };
    } else {
        const match = /^\/(s|listen|sets)\/([A-Za-z0-9_-]{43})$/.exec(path);
        if (!match) return [];
        const [, kind, token] = match;
        if (kind === "sets") {
            const set = await mongoose.connection.collection("listeningsets").findOne({ token }, { projection: { demoIds: 1 } });
            if (!set) return [];
            filter = { _id: { $in: set.demoIds } };
        } else {
            filter = { [kind === "s" ? "shareToken" : "listenToken"]: token };
        }
    }
    const songs = await DemoModel.find(filter).select("title").limit(30).lean();
    return songs.map(({ _id, title }) => ({ demoId: _id, title }));
}

if ((!account && !recording && !deletionQueue && !locate) ||
    (locate ? id !== undefined : !validId(id) && !(deletionQueue && !id)) || extra.length || !uri) {
    console.error("Set MONGODB_URI and run node scripts/moderate.mjs account suspend|restore ACCOUNT_ID");
    console.error("Or run node scripts/moderate.mjs recording withdraw|restore DEMO_ID");
    console.error("Or pipe a recording ID or listening URL into node scripts/moderate.mjs recording locate");
    console.error("Or run node scripts/moderate.mjs deletion list [AFTER_ACCOUNT_ID]");
    process.exitCode = 1;
} else {
    try {
        await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
        if (locate) {
            const reference = readFileSync(0, "utf8").trim();
            console.log(JSON.stringify(await locateRecordings(reference), null, 2));
        } else if (deletionQueue) {
            const requests = await UserModel.find({
                deletionRequestedAt: { $exists: true }, ...(id && { _id: { $gt: id } })
            }).select("_id +deletionRequestedAt").sort({ _id: 1 }).limit(100).lean();
            const rows = requests.map(({ _id, deletionRequestedAt }) => ({ accountId: _id, requestedAt: deletionRequestedAt }));
            console.log(JSON.stringify(rows, null, 2));
        } else {
            const restoring = action === "restore";
            const result = account
                ? await UserModel.updateOne({ _id: id, suspendedAt: { $exists: restoring } }, restoring
                    ? { $unset: { suspendedAt: 1 }, $inc: { sessionVersion: 1 } }
                    : { $set: { suspendedAt: new Date() }, $inc: { sessionVersion: 1 }, $unset: { recoveryCodeHash: 1 } })
                : await DemoModel.updateOne({ _id: id, withdrawnAt: { $exists: restoring } }, restoring
                    ? { $unset: { withdrawnAt: 1 } }
                    : { $set: { withdrawnAt: new Date() }, $unset: {
                        shareToken: 1, listenToken: 1, listenerIds: 1, pendingIds: 1, reviewVersionId: 1
                    } });
            console.log(result.matchedCount ? "Moderation state updated." : "No matching record in the expected state.");
        }
    } catch (error) {
        console.error("Moderation update failed:", error.name);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}
