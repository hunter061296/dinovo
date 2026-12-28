import bcrypt from "bcrypt";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { signToken } from "../src/lib/jwt";
import { prisma } from "../src/lib/prisma";
import { secureAccounts } from "../src/lib/secureAccounts";
import { app, as, makeUser } from "./helpers";
import { disconnectedRooms } from "./setup";

const NEW_PASSWORD = "a-much-better-one";
const me = (token: string) => request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
const passwordOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).passwordHash;

describe("ending a session", () => {
  it("cuts off a deactivated user on their very next request, and closes their screens", async () => {
    const [admin, host] = await Promise.all([as("ADMIN"), as("HOST")]);
    expect((await host.get("/api/guests")).status).toBe(200);

    expect((await admin.patch(`/api/users/${host.user.id}`, { isActive: false })).status).toBe(200);
    expect((await host.get("/api/guests")).status).toBe(401);
    expect(disconnectedRooms).toEqual([`user:${host.user.id}`]);

    // Reactivating lets them sign in again; it doesn't revive the old session.
    await admin.patch(`/api/users/${host.user.id}`, { isActive: true });
    expect((await host.get("/api/guests")).status).toBe(401);
  });

  it("applies a role change immediately", async () => {
    const [admin, manager] = await Promise.all([as("ADMIN"), as("ADMIN")]);
    await admin.patch(`/api/users/${manager.user.id}`, { role: "HOST" });
    expect((await manager.get("/api/users")).status).toBe(403);
  });

  it("still accepts a token issued before tokenVersion existed", async () => {
    const { user } = await makeUser("HOST");
    const old = signToken({ sub: user.id, email: user.email, name: user.name, role: user.role });
    expect((await me(old)).status).toBe(200);
  });
});

describe("passwords", () => {
  it("lets a user change their own, keeping this device signed in and no other", async () => {
    const host = await as("HOST");
    const res = await host.post("/api/auth/change-password", { currentPassword: "password123", newPassword: NEW_PASSWORD });
    expect(res.status).toBe(200);
    expect((await me(res.body.token)).status).toBe(200);
    expect((await me(host.token)).status).toBe(401);
    expect(await bcrypt.compare(NEW_PASSWORD, await passwordOf(host.user.id))).toBe(true);
  });

  it("refuses a wrong current password without ending the session", async () => {
    const host = await as("HOST");
    const res = await host.post("/api/auth/change-password", { currentPassword: "wrong", newPassword: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect((await me(host.token)).status).toBe(200);
  });

  it("never accepts the public default password as a new one", async () => {
    const [admin, host] = await Promise.all([as("ADMIN"), as("HOST")]);
    const created = await admin.post("/api/users", { email: "new@test.dev", name: "New", role: "HOST", password: "password123" });
    expect(created.status).toBe(400);
    expect((await admin.patch(`/api/users/${host.user.id}`, { password: "password123" })).status).toBe(400);
    const own = await host.post("/api/auth/change-password", { currentPassword: "password123", newPassword: "password123" });
    expect(own.status).toBe(400);
  });

  it("lets an admin, and only an admin, reset someone else's", async () => {
    const [admin, manager, host] = await Promise.all([as("ADMIN"), as("MANAGER"), as("HOST")]);
    expect((await manager.patch(`/api/users/${host.user.id}`, { password: NEW_PASSWORD })).status).toBe(403);

    const res = await admin.patch(`/api/users/${host.user.id}`, { password: NEW_PASSWORD });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    expect((await me(host.token)).status).toBe(401);
    expect(await bcrypt.compare(NEW_PASSWORD, await passwordOf(host.user.id))).toBe(true);
  });
});

describe("securing accounts on deploy", () => {
  it("replaces the public password, signs those accounts out, and gives admins the configured one", async () => {
    const [admin, host] = await Promise.all([as("ADMIN"), as("HOST")]);
    const log: string[] = [];
    await secureAccounts(prisma, NEW_PASSWORD, (m) => log.push(m));

    expect(await bcrypt.compare(NEW_PASSWORD, await passwordOf(admin.user.id))).toBe(true);
    expect(await bcrypt.compare("password123", await passwordOf(host.user.id))).toBe(false);
    expect(await bcrypt.compare(NEW_PASSWORD, await passwordOf(host.user.id))).toBe(false);
    expect((await me(admin.token)).status).toBe(401);
    expect(log.join("\n")).not.toContain(NEW_PASSWORD);
  });

  it.each([undefined, "short", "password123"])("logs a working generated password when ADMIN_PASSWORD is %s", async (configured) => {
    const { user } = await makeUser("ADMIN");
    const log: string[] = [];
    await secureAccounts(prisma, configured, (m) => log.push(m));
    const generated = log.join("\n").match(/change it in the app: (\S+)/)![1];
    expect(await bcrypt.compare(generated, await passwordOf(user.id))).toBe(true);
  });

  it("leaves accounts with their own password alone", async () => {
    const admin = await as("ADMIN");
    const passwordHash = await bcrypt.hash(NEW_PASSWORD, 4);
    await prisma.user.update({ where: { id: admin.user.id }, data: { passwordHash } });
    await secureAccounts(prisma, "something-else-entirely", () => {});
    expect(await passwordOf(admin.user.id)).toBe(passwordHash);
    expect((await me(admin.token)).status).toBe(200);
  });
});
