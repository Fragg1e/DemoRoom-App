import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import app from "../src/app.js";
import { AuthService } from "../src/services/auth.js";
import { UserModel } from "../src/models/userModel.js";
import { BandModel } from "../src/models/bandModel.js";
import { DemoModel } from "../src/models/demoModel.js";
import { DemoVersionModel } from "../src/models/demoVersionModel.js";
import { CommentModel } from "../src/models/commentModel.js";

vi.mock("../src/config/env.js", () => ({
    env: { jwtSecret: "demoroom-test-secret-for-signed-tokens", jwtExpiresIn: "15m" }
}));

const uri = process.env.TEST_MONGODB_URI;
const api = request(app);
const photo = "/api/users/profile/photo";

async function account() {
    const email = randomUUID() + "@example.test";
    const user = await UserModel.create({ username: "Sam Lee", email, passwordHash: "private",
        bio: "Private biography", instruments: ["Piano"] });
    return { user, auth: { Authorization: "Bearer " + new AuthService().createToken({ sub: user.id, email }) } };
}

async function setup() {
    const [owner, member, guest, outsider] = await Promise.all([account(), account(), account(), account()]);
    const band = await BandModel.create({ name: "Duo", ownerId: owner.user.id,
        memberIds: [owner.user.id, member.user.id], lineup: {
            [owner.user.id]: { instruments: ["Drums"], shareProfile: true, shareMembership: true }
        }
    });
    const shareToken = randomBytes(32).toString("base64url");
    const demo = await DemoModel.create({ title: "Test", description: "Test", userId: owner.user.id,
        bandId: band.id, shareToken, listenerIds: [guest.user.id] });
    const version = await DemoVersionModel.create({ demoId: demo.id, versionNumber: 1,
        audioPath: "sample.mp3", changeNote: "First" });
    await DemoModel.updateOne({ _id: demo.id }, { currentVersionId: version.id });
    const library = "/api/demos/" + demo.id + "/versions/1";
    return { owner, member, guest, outsider, band, demo, version, library, link: "/api/shared/" + shareToken };
}

async function image(background: string) {
    return sharp({ create: { width: 800, height: 600, channels: 3, background } })
        .withExif({ IFD0: { Artist: "Private metadata" } }).png().toBuffer();
}

describe.skipIf(!uri)("Author identities in comment threads", () => {
    beforeAll(async () => {
        await mongoose.connect(uri!, { dbName: "authors_test_" + randomUUID() });
    });
    afterAll(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    it("validates, resizes, strips metadata, replaces and removes the account photo", async () => {
        const { auth } = await account();
        await api.get(photo).expect(401);
        await api.put(photo).attach("photo", Buffer.from("invalid"), "example.png").expect(401);
        await api.put(photo).set(auth).attach("photo", Buffer.from("invalid"), "example.png").expect(400);
        await api.get(photo).set(auth).expect(404);
        await api.put(photo).set(auth).attach("photo", await image("red"), "example.png").expect(204);
        const first = await api.get(photo).set(auth).expect("Content-Type", /image\/jpeg/).expect(200);
        expect(first.headers["cache-control"]).toContain("no-store");
        const metadata = await sharp(first.body).metadata();
        expect(metadata).toMatchObject({ width: 192, height: 192 });
        expect(metadata.exif).toBeUndefined();
        await api.put(photo).set(auth).attach("photo", await image("blue"), "example.png").expect(204);
        const next = await api.get(photo).set(auth).expect(200);
        expect(next.body).not.toEqual(first.body);
        await api.delete(photo).set(auth).expect(204);
        await api.get(photo).set(auth).expect(404);
    });

    it.each(["band", "listeners"] as const)("resolves duplicate usernames and preserves older %s comments", async audience => {
        const { owner, member, guest, version, library, link } = await setup();
        const auth = audience === "band" ? member.auth : guest.auth;
        const path = audience === "band" ? library + "/comments" : link + "/versions/1/comments";
        await api.put(photo).set(owner.auth).attach("photo", await image("red"), "example.png").expect(204);
        const author = { id: owner.user.id, username: "Sam Lee", hasPhoto: true };
        const legacy = { versionId: version._id, createdAt: new Date(0), ...(audience === "listeners" && { audience }) };
        await CommentModel.collection.insertOne({ ...legacy, userId: owner.user._id, text: "Older comment" });
        await CommentModel.collection.insertOne({ ...legacy, userId: new mongoose.Types.ObjectId(), text: "Orphan comment" });
        const posted = await api.post(path).set(auth).send({ text: "Other author" }).expect(201);
        const other = audience === "band" ? member.user : guest.user;
        expect(posted.body.author).toEqual({ id: other.id, username: "Sam Lee", hasPhoto: false });
        const response = await api.get(path).set(auth).expect(200);
        if (audience === "band") {
            expect(posted.body).toMatchObject({ versionId: version.id, userId: other.id,
                updatedAt: expect.any(String), __v: 0 });
            expect(response.body[0]).toMatchObject({ versionId: version.id, userId: owner.user.id });
        } else {
            expect(posted.body.authorName).toBe("Sam Lee");
            expect(response.body[1]).toMatchObject({ authorName: "Unavailable author", author: null });
            expect(response.body.every((note: object) => !("userId" in note) && !("versionId" in note))).toBe(true);
        }
        expect(response.body.map(({ text, author }: { text: string; author: unknown }) => ({ text, author }))).toEqual([
            { text: "Older comment", author }, { text: "Orphan comment", author: null }, { text: "Other author", author: posted.body.author }
        ]);
        if (audience === "listeners") {
            const next = await DemoVersionModel.create({ demoId: version.demoId, versionNumber: 2,
                audioPath: "sample.mp3", changeNote: "Second" });
            await DemoModel.updateOne({ _id: version.demoId }, { currentVersionId: next.id });
            await api.get(path).set(guest.auth).expect(409);
            const history = await api.get(library + "/listener-comments").set(member.auth).expect(200);
            expect(history.body).toEqual(response.body);
            await api.get(library + "/listener-comments/authors/" + owner.user.id + "/photo").set(member.auth).expect(200);
        }
    });

    it("requires current thread access and applies musician profile visibility to each viewer", async () => {
        const { owner, member, guest, outsider, band, demo, library, link } = await setup();
        const privateThread = library + "/comments";
        const sharedThread = link + "/versions/1/comments";
        const author = "/authors/" + owner.user.id;
        await api.put(photo).set(owner.auth).attach("photo", await image("red"), "example.png").expect(204);
        await api.post(privateThread).set(owner.auth).send({ text: "Band note" }).expect(201);
        await api.post(sharedThread).set(owner.auth).send({ text: "Listener note" }).expect(201);

        const minimal = { id: owner.user.id, username: "Sam Lee", hasPhoto: true };
        const visible = await api.get(privateThread + author).set(member.auth).expect(200);
        expect(visible.body).toEqual({ ...minimal, bio: "Private biography", instruments: ["Piano"],
            bands: [{ _id: band.id, name: "Duo", instruments: ["Drums"] }] });
        await api.get(sharedThread + author).set(guest.auth).expect(200, minimal);
        for (const suffix of ["", "/photo"]) {
            await api.get(sharedThread + author + suffix).expect(401);
            await api.get(sharedThread + author + suffix).set(outsider.auth).expect(403);
            await api.get(privateThread + author + suffix).set(guest.auth).expect(403);
            await api.get(sharedThread + "/authors/" + outsider.user.id + suffix).set(guest.auth).expect(404);
        }
        await api.get(privateThread + author + "/photo").set(member.auth).expect(200);
        await api.get(sharedThread + author + "/photo").set(guest.auth).expect(200);
        await DemoModel.updateOne({ _id: demo.id }, { $pull: { listenerIds: guest.user.id } });
        await BandModel.updateOne({ _id: band.id }, { $pull: { memberIds: member.user.id } });
        for (const suffix of ["", "/photo"]) {
            await api.get(privateThread + author + suffix).set(member.auth).expect(403);
            await api.get(sharedThread + author + suffix).set(guest.auth).expect(403);
        }
    });
});
