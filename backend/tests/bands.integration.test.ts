import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import app from "../src/app.js";
import { AuthService } from "../src/services/auth.js";
import { BandModel } from "../src/models/bandModel.js";
import { UserModel } from "../src/models/userModel.js";
import { DemoModel } from "../src/models/demoModel.js";

vi.mock("../src/config/env.js", () => ({
    env: { jwtSecret: "demoroom-test-secret-for-signed-tokens", jwtExpiresIn: "15m" }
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
        const { body } = await api.post(base).set(auth, owner.token).send({ name: "Test" }).expect(201);
        const id = body._id;
        const band = base + "/" + id;
        const invites = band + "/invitations";
        const members = band + "/members";
        const invite = (token = owner.token, accountId = guest.id) =>
            api.post(invites).set(auth, token).send({ accountId });
        const accept = () => api.post(band + "/accept").set(auth, guest.token);
        const choose = (favouriteBandId: string | null) =>
            api.put(favourite).set(auth, guest.token).send({ favouriteBandId });
        await invite(owner.token, "bad").expect(400);
        await invite(owner.token, new mongoose.Types.ObjectId().toString()).expect(404);
        await invite(other.token).expect(404);
        await invite().expect(204);
        await invite().expect(409);
        await api.get(inbox).set(auth, other.token).expect(200, []);
        await api.get(inbox).set(auth, guest.token).expect(200, [{ _id: id, name: "Test" }]);
        await api.get(members).set(auth, owner.token).expect(200, {
            members: [{ _id: owner.id, username: "owner" }],
            invitations: [{ _id: guest.id, username: "guest" }]
        });
        expect(JSON.stringify((await api.get(base).set(auth, owner.token)).body)).not.toContain(guest.id);
        await api.post(band + "/accept").set(auth, other.token).expect(404);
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
        await api.get(members).set(auth, guest.token).expect(404);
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
