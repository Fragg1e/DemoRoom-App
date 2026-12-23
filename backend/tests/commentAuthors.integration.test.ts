import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import app from "../src/app.js";
import { commentService } from "../src/controllers/comment.js";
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
    it.each(["band", "listeners"] as const)("scopes %s replies and permits only the active author to manage them", async audience => {
        const { owner, member, guest, band, demo, version: original, library, link } = await setup();
        const author = audience === "band" ? member : guest;
        const path = audience === "band" ? library + "/comments" : link + "/versions/1/comments";
        const other = audience === "band" ? link + "/versions/1/comments" : library + "/comments";
        const root = (await api.post(path).set(author.auth).send({ text: "Original" }).expect(201)).body;
        const id = root.id ?? root._id;
        await api.post(other).set(owner.auth).send({ text: "Cross-thread", parentId: id }).expect(404);
        const reply = (await api.post(path).set(owner.auth).send({ text: "Reply", parentId: id }).expect(201)).body;
        expect(reply.parentId).toBe(id);
        await api.patch(path + "/" + id).set(owner.auth).send({ text: "Owner override" }).expect(403);
        await api.delete(path + "/" + id).set(owner.auth).expect(403);
        const edited = await api.patch(path + "/" + id).set(author.auth).send({ text: "Edited" }).expect(200);
        expect(edited.body).toMatchObject({ text: "Edited", editedAt: expect.any(String) });
        const version = await DemoVersionModel.create({ demoId: demo.id, versionNumber: 2,
            audioPath: "sample.mp3", changeNote: "Second" });
        await DemoModel.updateOne({ _id: demo.id }, { currentVersionId: version.id });
        const nextPath = path.replace("/versions/1/", "/versions/2/");
        await api.post(nextPath).set(author.auth).send({ text: "Wrong mix", parentId: id }).expect(404);
        if (audience === "listeners") {
            await api.patch(path + "/" + id).set(author.auth).send({ text: "Old mix" }).expect(409);
            await DemoModel.updateOne({ _id: demo.id }, { $set: { currentVersionId: original.id } });
        }
        await api.delete(path + "/" + id).set(author.auth).expect(204);
        await api.put(path + "/" + id + "/reactions").set(owner.auth).send({ emoji: "🔥" }).expect(404);
        const response = await api.get(path).set(owner.auth).expect(200);
        expect(response.body).toMatchObject([{ text: "", deleted: true }, { parentId: id, text: "Reply" }]);
        await BandModel.updateOne({ _id: band.id }, { $pull: { memberIds: author.user.id } });
        await DemoModel.updateOne({ _id: demo.id }, { $pull: { listenerIds: author.user.id } });
        await api.get(path).set(author.auth).expect(403);
        await api.delete(path + "/" + id).set(author.auth).expect(403);
        await api.patch(path + "/" + id).set(author.auth).send({ text: "No access" }).expect(403);
    });

    it.each(["band", "listeners"] as const)("keeps %s comment reactions separate, private and idempotent", async audience => {
        const { owner, member, guest, outsider, band, demo, library, link } = await setup();
        const person = audience === "band" ? member : guest;
        const path = audience === "band" ? library + "/comments" : link + "/versions/1/comments";
        const post = (await api.post(path).set(owner.auth).send({ text: "Original" }).expect(201)).body;
        const url = path + "/" + (post.id ?? post._id) + "/reactions";
        const put = (auth: typeof owner.auth, emoji: string) => api.put(url).set(auth).send({ emoji });
        await Promise.all([put(person.auth, "🔥").expect(200), put(person.auth, "🔥").expect(200)]);
        await put(person.auth, "❤️").expect(200);
        await put(owner.auth, "🔥").expect(200);
        await put(person.auth, "text").expect(400);
        const list = await api.get(url).set(owner.auth).expect(200);
        expect(list.body).toEqual(expect.arrayContaining([
            { author: { id: person.user.id, username: "Sam Lee", hasPhoto: false }, emojis: ["🔥", "❤️"] },
            { author: { id: owner.user.id, username: "Sam Lee", hasPhoto: false }, emojis: ["🔥"] }
        ]));
        expect(list.body).toHaveLength(2);
        await api.get(path + "/authors/" + person.user.id).set(owner.auth).expect(200);
        await api.get(url).set(outsider.auth).expect(403);
        const fetched = await api.get(path).set(person.auth).expect(200);
        expect(fetched.body[0].reactions).toEqual([{ emoji: "🔥", count: 2, mine: true }, { emoji: "❤️", count: 1, mine: true }]);
        expect(fetched.body[0]).not.toHaveProperty("reactionUsers");
        await api.get(link + "/reaction").set(owner.auth).expect(200,
            { counts: { like: 0, fire: 0, applause: 0, mindBlown: 0 }, mine: null });
        await api.delete(url).set(person.auth).send({ emoji: "❤️" }).expect(200);
        await api.delete(url).set(person.auth).send({ emoji: "❤️" }).expect(200);
        await BandModel.updateOne({ _id: band.id }, { $pull: { memberIds: person.user.id } });
        await DemoModel.updateOne({ _id: demo.id }, { $pull: { listenerIds: person.user.id } });
        await api.get(url).set(person.auth).expect(403);
        await put(person.auth, "🔥").expect(403);
        const after = await api.get(url).set(owner.auth).expect(200);
        expect(after.body.map(({ author }: { author: { id: string } }) => author.id)).toEqual([owner.user.id]);
        await api.get(path + "/authors/" + person.user.id).set(owner.auth).expect(404);
    });
    it.each(["band", "listeners", "history"] as const)("rechecks the viewer when %s reaction access is revoked after routing", async audience => {
        const { owner, member, guest, band, demo, library, link } = await setup();
        const viewer = audience === "listeners" ? guest : member;
        const path = audience === "band" ? library + "/comments" : link + "/versions/1/comments";
        const read = audience === "history" ? library + "/listener-comments" : path;
        if (audience === "history") {
            // Access through a shared link does not give access to its library history.
            await DemoModel.updateOne({ _id: demo.id }, { $addToSet: { listenerIds: viewer.user.id } });
        }
        const note = (await api.post(path).set(owner.auth).send({ text: "Reactions" }).expect(201)).body;
        const suffix = "/" + (note.id ?? note._id) + "/reactions";
        await api.put(path + suffix).set(owner.auth).send({ emoji: "🔥" }).expect(200);
        const reactors = commentService.reactors.bind(commentService);
        const race = vi.spyOn(commentService, "reactors").mockImplementationOnce(async (scope, id) => {
            if (audience === "listeners") {
                await DemoModel.updateOne({ _id: demo.id }, { $pull: { listenerIds: viewer.user.id } });
            } else {
                await BandModel.updateOne({ _id: band.id }, { $pull: { memberIds: viewer.user.id } });
            }
            return reactors(scope, id);
        });
        try {
            await api.get(read + suffix).set(viewer.auth).expect(403);
        } finally {
            race.mockRestore();
        }
    });
    it.each(["link", "mix"] as const)("rechecks the shared %s before returning reaction identities", async change => {
        const { owner, demo, link } = await setup();
        const path = link + "/versions/1/comments";
        const note = (await api.post(path).set(owner.auth).send({ text: "Reactions" }).expect(201)).body;
        const url = path + "/" + note.id + "/reactions";
        await api.put(url).set(owner.auth).send({ emoji: "🔥" }).expect(200);
        const reactors = commentService.reactors.bind(commentService);
        const race = vi.spyOn(commentService, "reactors").mockImplementationOnce(async (scope, id) => {
            if (change === "link") {
                await DemoModel.updateOne({ _id: demo.id }, { $set: { shareToken: randomBytes(32).toString("base64url") } });
            } else {
                const next = await DemoVersionModel.create({ demoId: demo.id, versionNumber: 2,
                    audioPath: "sample.mp3", changeNote: "Second" });
                await DemoModel.updateOne({ _id: demo.id }, { $set: { currentVersionId: next.id } });
            }
            return reactors(scope, id);
        });
        try {
            await api.get(url).set(owner.auth).expect(change === "link" ? 404 : 409);
        } finally {
            race.mockRestore();
        }
    });
    it.each(["", "/photo"])("rechecks a viewer before sharing a reaction-only author%s", async suffix => {
        const { owner, member, guest, demo, link } = await setup();
        const path = link + "/versions/1/comments";
        await api.put(photo).set(member.auth).attach("photo", await image("red"), "example.png").expect(204);
        const note = (await api.post(path).set(owner.auth).send({ text: "Reactions" }).expect(201)).body;
        await api.put(path + "/" + note.id + "/reactions").set(member.auth).send({ emoji: "🔥" }).expect(200);
        const profile = path + "/authors/" + member.user.id + suffix;
        await api.get(profile).set(guest.auth).expect(200);
        const exists = CommentModel.exists.bind(CommentModel);
        const race = vi.spyOn(CommentModel, "exists").mockImplementationOnce(filter => exists(filter).transform(async result => {
            await DemoModel.updateOne({ _id: demo.id }, { $pull: { listenerIds: guest.user.id } });
            return result;
        }));
        try {
            await api.get(profile).set(guest.auth).expect(403);
        } finally {
            race.mockRestore();
        }
    });
    it.each(["band", "listeners"] as const)("redacts a deleted %s comment and removes its identity grants", async audience => {
        const { owner, member, guest, outsider, band, demo, library, link } = await setup();
        const author = audience === "band" ? member : guest;
        const path = audience === "band" ? library + "/comments" : link + "/versions/1/comments";
        await BandModel.updateOne({ _id: band.id }, { $addToSet: { memberIds: outsider.user.id } });
        await DemoModel.updateOne({ _id: demo.id }, { $addToSet: { listenerIds: outsider.user.id } });
        for (const person of [author, outsider]) {
            await api.put(photo).set(person.auth).attach("photo", await image("red"), "example.png").expect(204);
        }
        const original = (await api.post(path).set(author.auth).send({ text: "Original" }).expect(201)).body;
        const id = original.id ?? original._id;
        await api.post(path).set(owner.auth).send({ text: "Surviving reply", parentId: id }).expect(201);
        await api.put(path + "/" + id + "/reactions").set(outsider.auth).send({ emoji: "🔥" }).expect(200);
        const authorUrl = path + "/authors/" + author.user.id;
        const reactorUrl = path + "/authors/" + outsider.user.id;
        for (const url of [authorUrl, reactorUrl]) {
            await api.get(url).set(owner.auth).expect(200);
            await api.get(url + "/photo").set(owner.auth).expect(200);
        }
        await api.delete(path + "/" + id).set(author.auth).expect(204);

        const response = await api.get(path).set(owner.auth).expect(200);
        expect(response.body).toMatchObject([{ text: "", author: null, deleted: true }, { parentId: id, text: "Surviving reply" }]);
        expect(response.body[0]).not.toHaveProperty("userId");
        expect(response.body[0]).not.toHaveProperty("reactions");
        if (audience === "listeners") expect(response.body[0].authorName).toBe("Unavailable author");
        for (const url of [authorUrl, reactorUrl]) {
            await api.get(url).set(owner.auth).expect(404);
            await api.get(url + "/photo").set(owner.auth).expect(404);
        }
    });
});
