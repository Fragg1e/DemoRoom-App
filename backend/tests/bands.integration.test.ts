import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import app from "../src/app.js";
import { AuthService } from "../src/services/auth.js";
import { BandModel } from "../src/models/bandModel.js";
import { UserModel } from "../src/models/userModel.js";
import { DemoModel } from "../src/models/demoModel.js";
import { UserService } from "../src/services/userService.js";

vi.mock("../src/config/env.js", () => ({
    env: { jwtSecret: "demoroom-test-secret-for-signed-tokens", jwtExpiresIn: "15m", registrationEnabled: true }
}));

const uri = process.env.TEST_MONGODB_URI;
const api = request(app);
const base = "/api/bands";
const favourite = base + "/favourite";
const inbox = base + "/invitations";

async function account(username: string) {
    const email = username + "@example.test";
    const { id } = await UserModel.create({ username, email, passwordHash: "private" });
    return { id, token: "Bearer " + new AuthService().createToken({ sub: id, email }) };
}

describe.skipIf(!uri)("Band management", () => {
    beforeAll(async () => {
        await mongoose.connect(uri!, { dbName: "bands_test_" + randomUUID() });
        await BandModel.init();
    });

    afterAll(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    it("invalidates old logins and desktop sync grants when credentials change", async () => {
        const email = "security-controls@example.test";
        const currentPassword = "pineapple umbrella castle 6";
        const password = "lavender cactus atlas runway 3";
        const user = await new UserService().createUser("Security Controls", email, currentPassword);
        const signIn = async (secret: string) => "Bearer " + (
            await api.post("/api/users/login").send({ email, password: secret }).expect(200)
        ).body.token;
        const session = await signIn(currentPassword);
        const band = await BandModel.create({ name: "Sync", ownerId: user.id, memberIds: [user.id] });
        const song = await DemoModel.create({ title: "Test", description: "Test", bandId: band.id, userId: user.id });
        const mix = await mongoose.connection.collection("demoversions").insertOne({
            demoId: song._id, versionNumber: 1, audioPath: "recordings/unread.mp3", changeNote: "Test"
        });
        await song.updateOne({ currentVersionId: mix.insertedId });
        const grant = (await api.post(`/api/sync/demo/${song.id}`).set("Authorization", session)
            .send({ latest: true }).expect(200)).body.token;
        const manifest = () => api.get("/api/sync/manifest").set("Authorization", "Sync " + grant);
        await manifest().expect(200);

        const exported = await api.get("/api/users/me/export").set("Authorization", session).expect(200);
        const records = exported.body;
        expect(records.account.email).toBe(email);
        expect(records.account).not.toHaveProperty("passwordHash");
        expect(records.demos).toHaveLength(1);
        await api.post("/api/users/me/password").set("Authorization", session).send({ currentPassword, password }).expect(204);
        await api.get("/api/users/me").set("Authorization", session).expect(401);
        await manifest().expect(401);
        await api.post("/api/users/login").send({ email, password: currentPassword }).expect(401);
        const current = await signIn(password);
        await api.delete("/api/users/me/sessions").set("Authorization", current).expect(204);
        await api.get("/api/users/me").set("Authorization", current).expect(401);
        await signIn(password);
    });

    it("replaces saved recovery codes and consumes the active code only once", async () => {
        const email = "recovery@example.test";
        const currentPassword = "rehearsal station tomato willow 24";
        const password = "engine avocado skyline fabric 47";
        await new UserService().createUser("Recovery Fixture", email, currentPassword);
        const session = "Bearer " + (
            await api.post("/api/users/login").send({ email, password: currentPassword }).expect(200)
        ).body.token;
        const issue = () => api.post("/api/users/me/recovery-code").set("Authorization", session)
            .send({ currentPassword }).expect(200);
        const previous = (await issue()).body.code;
        const active = (await issue()).body.code;
        expect(active).not.toBe(previous);
        expect((await UserModel.findOne({ email }).select("+recoveryCodeHash")).recoveryCodeHash).not.toBe(active);
        const recover = (code: string) => api.post("/api/users/recover").send({ email, code, password });
        await recover(previous).expect(400);
        const raced = await Promise.all([recover(active), recover(active)]);
        expect(raced.map(response => response.status).sort()).toEqual([204, 400]);
        await api.get("/api/users/me").set("Authorization", session).expect(401);
        await api.post("/api/users/login").send({ email, password }).expect(200);
    });

    it("requires the account password for a deletion request and lets the owner cancel", async () => {
        const currentPassword = "plum geometry paperback mosaic 583";
        const user = await new UserService().createUser("Deletion Fixture", "deletion-fixture@example.test", currentPassword);
        const session = "Bearer " + new AuthService().createToken({ sub: user.id });
        const path = "/api/users/me/deletion-request";

        await api.post(path).send({ currentPassword }).expect(401);
        await api.post(path).set("Authorization", session).send({ currentPassword: "different password" }).expect(400);
        const submit = () => api.post(path).set("Authorization", session).send({ currentPassword }).expect(200);
        const [first, second] = await Promise.all([submit(), submit()]);
        expect(first.body.requestedAt).toMatch(/^\d{4}-/);
        expect(second.body).toEqual(first.body);
        await api.get(path).set("Authorization", session).expect(200, first.body);
        await api.delete(path).set("Authorization", session).expect(204);
        await api.get(path).set("Authorization", session).expect(200, { requestedAt: null });
        expect(await UserModel.exists({ _id: user.id })).not.toBeNull();
    });

    it("lets owners issue, replace and revoke expiring single-use band links", async () => {
        const owner = await account("link-owner");
        const member = await account("link-member");
        const guest = await account("link-guest");
        const other = await account("link-other");
        const group = await BandModel.create({ name: "Link band", ownerId: owner.id, memberIds: [owner.id, member.id] });
        const path = `${base}/${group.id}/invite-link`;
        const auth = "Authorization";
        const create = async () => {
            const { body } = await api.post(path).set(auth, owner.token).expect(201).expect("Cache-Control", "no-store");
            expect(body.path).toMatch(/^\/join\/[A-Za-z0-9_-]{43}$/);
            return base + "/invite-links/" + body.path.split("/").at(-1);
        };
        await api.post(path).set(auth, member.token).expect(404);
        await api.delete(path).set(auth, member.token).expect(404);
        const personal = (await api.put(base + "/personal").set(auth, owner.token)).body;
        await api.post(`${base}/${personal._id}/invite-link`).set(auth, owner.token).expect(404);
        const expired = await create();
        await BandModel.updateOne({ _id: group.id }, { $set: { "inviteLink.expiresAt": new Date(0) } });
        await api.get(expired).set(auth, guest.token).expect(404);
        const revoked = await create();
        await api.delete(path).set(auth, owner.token).expect(204);
        await api.get(revoked).set(auth, guest.token).expect(404);
        const replaced = await create();
        const active = await create();
        await api.get(replaced).set(auth, guest.token).expect(404);
        await api.get(active).expect(401);
        await api.get(active).set(auth, member.token).expect(404);
        await api.get(active).set(auth, guest.token).expect(200, { name: group.name });
        await api.get(`${base}/${group.id}`).set(auth, guest.token).expect(403);
        await api.post(active).set(auth, guest.token).send({ instruments: [] }).expect(400);

        const contenders = [guest, other];
        const results = await Promise.all(contenders.map(candidate =>
            api.post(active).set(auth, candidate.token).send({ instruments: ["Bass"] })));
        expect(results.map(result => result.status).sort()).toEqual([200, 404]);
        const winner = contenders[results.findIndex(result => result.status === 200)];
        const roster = (await api.get(`${base}/${group.id}/members`).set(auth, winner.token).expect(200)).body;
        expect(roster.mine).toEqual({ instruments: ["Bass"], shareProfile: false, shareMembership: false });
        await api.get(active).set(auth, guest.token).expect(404);
    });

    it("isolates release drafts and requires current membership even for creators", async () => {
        const owner = await account("producer");
        const writer = await account("writer");
        const auth = "Authorization";
        const group = await BandModel.create({ name: "Duo", ownerId: owner.id, memberIds: [owner.id, writer.id] });
        const solo = (await api.put(base + "/personal").set(auth, writer.token)).body;
        const path = base + "/" + group.id + "/releases";
        const personal = base + "/" + solo._id + "/releases";
        await api.get(path).expect(401);
        await api.post(personal).set(auth, owner.token).send({}).expect(404);
        await api.post(personal).set(auth, writer.token).send({}).expect(201);
        await api.post(path).set(auth, writer.token).send({ creatorId: owner.id }).expect(400);
        await api.post(path).set(auth, writer.token).send({ releaseDate: "2026-02-31" }).expect(400);
        for (const type of ["Single", "EP", "Album"]) {
            const draft = (await api.post(path).set(auth, writer.token).send({ type }).expect(201)).body;
            expect(draft).toMatchObject({ type, title: "", artist: "", releaseDate: "", canEdit: true });
            const item = "/" + draft._id;
            await api.put(personal + item).set(auth, writer.token).send({}).expect(404);
            await api.put(path + item).set(auth, owner.token).send({}).expect(404);
            const changes = { type: type === "Single" ? "EP" : "Single", title: type, artist: "Duo", releaseDate: "2027-01-02" };
            await api.put(path + item).set(auth, writer.token).send(changes).expect(200);
            const list = (await api.get(path).set(auth, owner.token).expect(200)).body.releases;
            expect(list).toContainEqual(expect.objectContaining({ ...changes, _id: draft._id, canEdit: false }));
        }
        expect((await api.get(personal).set(auth, writer.token)).body.releases).toHaveLength(1);
        const first = (await api.get(path).set(auth, writer.token)).body.releases[0];
        await api.post(base + "/" + group.id + "/leave").set(auth, writer.token).expect(204);
        await api.get(path).set(auth, writer.token).expect(404);
        await api.post(path).set(auth, writer.token).send({}).expect(404);
        await api.put(path + "/" + first._id).set(auth, writer.token).send({}).expect(404);
    });
    it("accepts a strong 12-character password and rejects predictable choices", async () => {
        const path = "/api/users/register";
        const account = { username: "Solo Musician", email: "strength@example.test" };
        for (const password of ["Short!4tQz", "password1234", "aaaaaaaaaaaaaaaa", "Solo Musician", "🎸🪕🪘🎺🎷🎹"]) {
            const response = await api.post(path).send({ ...account, password }).expect(400);
            expect(response.body.errors).toEqual(expect.arrayContaining([
                expect.objectContaining({ path: ["body", "password"] })
            ]));
            expect(response.text).not.toContain(password);
        }
        const password = "C9!uTx4%Za2p";
        await api.post(path).send({ ...account, password }).expect(201);
        await api.post("/api/users/login").send({ email: account.email, password }).expect(200);
    });

    it("keeps musician profiles private across sign-ins", async () => {
        const path = "/api/users/profile";
        const auth = "Authorization";
        const other = await account("othermusician");
        const credentials = { email: "solo@example.test", password: "my-private-password" };
        await api.post("/api/users/register").send({ username: "Solo", ...credentials }).expect(201);
        const login = async () => "Bearer " + (await api.post("/api/users/login").send(credentials).expect(200)).body.token;
        const token = await login();
        const empty = { bio: "", instruments: [] };
        await api.get(path).expect(401);
        await api.put(path).send(empty).expect(401);
        await api.get(path).set(auth, token).expect(200, empty);
        for (const fields of [{ userId: other.id }, { bio: "x".repeat(501) }, { instruments: [" "] },
            { instruments: ["x".repeat(41)] }, { instruments: Array(21).fill("a") }]) {
            await api.put(path).set(auth, token).send({ ...empty, ...fields }).expect(400);
        }
        const profile = { bio: "Jazz", instruments: ["Bass", "Kora"] };
        await api.put(path).set(auth, token).send({ bio: " Jazz ", instruments: [" Bass ", "Kora", "bass"] })
            .expect(200, profile);
        const renewed = await login();
        await api.get(path).set(auth, renewed).expect(200, profile);
        await api.get(path).set(auth, other.token).expect(200, empty);
        await api.put(path).set(auth, token).send(empty).expect(200, empty);
        await api.get(path).set(auth, token).expect(200, empty);
    });

    it("scopes instruments and profile sharing to active memberships", async () => {
        const a = await account("singer");
        const b = await account("viewer");
        const c = await account("friend");
        const auth = "Authorization";
        await UserModel.updateOne({ _id: a.id }, { bio: "Private", instruments: ["Oboe"] });
        await api.post(base).set(auth, b.token).send({ name: "One" }).expect(400);
        const first = (await api.post(base).set(auth, b.token)
            .send({ name: "One", instruments: ["Bass"] }).expect(201)).body;
        const second = await BandModel.create({ name: "Two", ownerId: c.id, memberIds: [c.id, a.id] });
        const path = base + "/" + first._id;
        const other = base + "/" + second.id;
        const join = async () => {
            await api.post(path + "/invitations").set(auth, b.token).send({ accountId: a.id }).expect(204);
            await api.post(path + "/accept").set(auth, a.token).send({ instruments: [] }).expect(400);
            await api.post(path + "/accept").set(auth, a.token).send({ instruments: ["Vocals", "Guitar"] }).expect(204);
        };
        await join();
        const profile = () => api.get(path + "/members/" + a.id).set(auth, b.token);
        const roster = (await api.get(path + "/members").set(auth, a.token)).body;
        expect(roster.members).toContainEqual({ _id: b.id, username: "viewer", instruments: ["Bass"] });
        expect((await api.get(other + "/members").set(auth, a.token)).body.mine.instruments).toEqual([]);
        const hidden = { _id: a.id, username: "singer", bands: [
            { _id: first._id, name: "One", instruments: ["Vocals", "Guitar"] }
        ] };
        await profile().expect(200, hidden);
        const edit = (url: string, instruments: string[]) => api.put(url + "/membership").set(auth, a.token)
            .send({ instruments, shareMembership: true, shareProfile: true });
        await edit(other, ["Keys"]).expect(204);
        await edit(path, ["Lute"]).expect(204);
        const shown = (await profile()).body;
        expect(shown).toMatchObject({ bio: "Private", instruments: ["Oboe"] });
        expect(shown.bands.map((x: any) => x.instruments)).toEqual([["Lute"], ["Keys"]]);
        await api.get(other + "/members").set(auth, b.token).expect(404);
        await api.post(other + "/leave").set(auth, a.token).expect(204);
        expect((await profile()).body.bands).toHaveLength(1);
        await api.delete(path + "/members/" + a.id).set(auth, b.token).expect(204);
        await profile().expect(404);
        await edit(path, ["Keys"]).expect(404);
        await join();
        await profile().expect(200, hidden);
    });

    it("only lets the owner rename a named band without changing relationships", async () => {
        const owner = await account("leader");
        const member = await account("drummer");
        const outsider = await account("visitor");
        const band = await BandModel.create({ name: "Original", ownerId: owner.id,
            memberIds: [owner.id, member.id], invitationIds: [outsider.id] });
        const path = base + "/" + band.id;
        const auth = "Authorization";
        await api.patch(path).send({ name: "New" }).expect(401);
        for (const user of [member, outsider]) {
            await api.patch(path).set(auth, user.token).send({ name: "New" }).expect(404);
        }
        const personal = await api.put(base + "/personal").set(auth, owner.token).expect(200);
        await api.patch(base + "/" + personal.body._id).set(auth, owner.token).send({ name: "New" }).expect(404);
        for (const body of [{}, { name: " " }, { name: "x".repeat(61) },
            ...["ownerId", "memberIds", "invitationIds", "personal"].map(key => ({ name: "New", [key]: true }))]) {
            await api.patch(path).set(auth, owner.token).send(body).expect(400);
        }
        expect((await BandModel.findById(band.id))?.name).toBe("Original");
        const result = await api.patch(path).set(auth, owner.token).send({ name: "  New  " }).expect(200);
        expect(result.body).toMatchObject({ _id: band.id, name: "New", ownerId: owner.id,
            memberIds: [owner.id, member.id] });
        expect(result.body.invitationIds).toBeUndefined();
        expect((await api.get(inbox).set(auth, outsider.token)).body).toEqual([{ _id: band.id, name: "New" }]);
    });

    it("enforces owner and invitation identity, protects private fields and revokes membership", async () => {
        const owner = await account("owner");
        const guest = await account("guest");
        const other = await account("other");
        const auth = "Authorization";
        await api.get(inbox).expect(401);
        const { body } = await api.post(base).set(auth, owner.token).send({ name: "Test", instruments: ["Bass"] }).expect(201);
        const id = body._id;
        const band = base + "/" + id;
        const invites = band + "/invitations";
        const members = band + "/members";
        const invite = (token = owner.token, accountId = guest.id) =>
            api.post(invites).set(auth, token).send({ accountId });
        const accept = () => api.post(band + "/accept").set(auth, guest.token).send({ instruments: ["Vocals"] });
        const choose = (favouriteBandId: string | null) =>
            api.put(favourite).set(auth, guest.token).send({ favouriteBandId });
        await invite(owner.token, "bad").expect(400);
        await invite(owner.token, new mongoose.Types.ObjectId().toString()).expect(404);
        await invite(other.token).expect(404);
        await invite().expect(204);
        await invite().expect(409);
        await api.get(inbox).set(auth, other.token).expect(200, []);
        await api.get(inbox).set(auth, guest.token).expect(200, [{ _id: id, name: "Test" }]);
        expect((await api.get(members).set(auth, owner.token).expect(200)).body).toMatchObject({
            members: [{ _id: owner.id, username: "owner" }],
            invitations: [{ _id: guest.id, username: "guest" }]
        });
        expect(JSON.stringify((await api.get(base).set(auth, owner.token)).body)).not.toContain(guest.id);
        await api.post(band + "/accept").set(auth, other.token).send({ instruments: ["Vocals"] }).expect(404);
        await choose(id).expect(404);
        await api.delete(invites + "/" + guest.id).set(auth, owner.token).expect(204);
        await accept().expect(404);
        await invite().expect(204);
        await api.post(band + "/decline").set(auth, guest.token).expect(204);
        await accept().expect(404);
        await invite().expect(204);
        expect((await Promise.all([accept(), accept()])).map(r => r.status).sort()).toEqual([204, 404]);
        await invite().expect(409);
        await invite(guest.token, other.id).expect(404);
        expect((await api.get(members).set(auth, guest.token).expect(200)).body.invitations).toBeUndefined();
        await api.delete(members + "/" + owner.id).set(auth, owner.token).expect(404);
        await api.post(band + "/leave").set(auth, owner.token).expect(404);
        await choose(id).expect(200, { favouriteBandId: id });
        await api.get(favourite).set(auth, owner.token).expect(200, { favouriteBandId: null });
        await choose(null).expect(200, { favouriteBandId: null });
        await choose(id).expect(200);
        const demo = await DemoModel.create({ title: "Test", description: "Test", userId: owner.id, bandId: id, listenerIds: [guest.id] });
        const url = "/api/demos/" + demo.id;
        await api.get(url).set(auth, guest.token).expect(200);
        await api.delete(members + "/" + guest.id).set(auth, other.token).expect(404);
        await api.delete(members + "/" + guest.id).set(auth, owner.token).expect(204);
        expect((await UserModel.findById(guest.id))!.favouriteBandId).toBeNull();
        await api.get(url).set(auth, guest.token).expect(403);
        await api.get(url + "/versions/1/audio").set(auth, guest.token).expect(403);
        expect(await DemoModel.exists({ _id: demo.id, listenerIds: guest.id })).toBeTruthy();
        await invite().expect(204);
        await accept().expect(204);
        await api.post(band + "/leave").set(auth, guest.token).expect(204);
        await UserModel.updateOne({ _id: guest.id }, { favouriteBandId: id });
        await api.get(favourite).set(auth, guest.token).expect(200, { favouriteBandId: null });
        expect((await UserModel.findById(guest.id))!.favouriteBandId).toBeNull();
        const personal = (await api.put(base + "/personal").set(auth, guest.token)).body._id;
        await choose(personal).expect(404);
        await api.post(base + "/" + personal + "/invitations").set(auth, guest.token)
            .send({ accountId: other.id }).expect(404);
        await api.post(base + "/" + personal + "/leave").set(auth, guest.token).expect(404);
    });
});
