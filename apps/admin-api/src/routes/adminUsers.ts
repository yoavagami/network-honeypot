import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import argon2 from "argon2";
import { eq, sql } from "drizzle-orm";
import { schema } from "@honeypot/db";
import { hashIp, resolveClientIp } from "@honeypot/detection";
import { db } from "../db.js";
import { config } from "../config.js";
import { audit } from "../audit.js";

/**
 * Dashboard account management, superadmin only. A superadmin can add regular 'admin' accounts
 * (choosing their username and password), change an account's username or password, and remove
 * or restore an account. Superadmin accounts are listed but can't be changed here: they stay
 * managed on the server with `pnpm create-superadmin`.
 *
 * Three independent gates: middleware.ts 404s non-superadmins before this runs; every handler
 * checks the role again; and migration 0014 limits admin_api_role so the database itself refuses
 * to create a superadmin, change a role, or touch a superadmin account.
 *
 * "Remove" disables the account and signs it out instead of deleting the row, so its audit
 * history stays attached and its username can't be reused by someone else.
 */

export const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export function validateUsername(u: unknown): string | null {
  return typeof u === "string" && USERNAME_RE.test(u) ? null : "Username must be 3–32 characters: letters, digits, dot, dash or underscore.";
}

export function validatePassword(p: unknown): string | null {
  if (typeof p !== "string") return "Password is required.";
  if (p.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters.`;
  if (p.length > PASSWORD_MAX) return `Password must be at most ${PASSWORD_MAX} characters.`;
  if (p.trim() !== p) return "Password can't start or end with a space.";
  return null;
}

function notSuperadmin(request: FastifyRequest, reply: FastifyReply): boolean {
  if (request.adminSession?.role === "superadmin") return false;
  reply.callNotFound();
  return true;
}

function bad(reply: FastifyReply, status: number, code: string, message: string) {
  reply.status(status).send({ error: { code, message } });
}

function ipHashOf(request: FastifyRequest) {
  return hashIp(resolveClientIp(request.ip, request.headers["cf-connecting-ip"], config.trustCfConnectingIp), config.ipHashSecret);
}

async function usernameTaken(username: string, exceptId?: string) {
  const rows = await db
    .select({ id: schema.adminUsers.adminUserId })
    .from(schema.adminUsers)
    .where(sql`lower(${schema.adminUsers.username}) = lower(${username})`);
  return rows.some((r) => r.id !== exceptId);
}

/** The account to change: must exist and be a regular admin. Sends the error reply itself. */
async function editableTarget(id: string, reply: FastifyReply) {
  const [user] = /^[0-9a-f-]{36}$/i.test(id) ? await db.select().from(schema.adminUsers).where(eq(schema.adminUsers.adminUserId, id)).limit(1) : [];
  if (!user) {
    bad(reply, 404, "not_found", "No such account.");
    return null;
  }
  if (user.role !== "admin") {
    bad(reply, 403, "superadmin_protected", "Superadmin accounts can't be changed from the dashboard.");
    return null;
  }
  return user;
}

const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === "23505";

export function registerAdminUserRoutes(app: FastifyInstance) {
  app.get("/api/admin-users", async (request, reply) => {
    if (notSuperadmin(request, reply)) return;
    const rows = await db
      .select({
        id: schema.adminUsers.adminUserId,
        username: schema.adminUsers.username,
        role: schema.adminUsers.role,
        disabled: schema.adminUsers.disabled,
        createdAt: schema.adminUsers.createdAt,
        lastLoginAt: schema.adminUsers.lastLoginAt,
        // Qualified on purpose: Drizzle renders the column bare, which inside this subquery would
        // resolve to s.admin_user_id and count every session.
        activeSessions: sql<number>`(select count(*)::int from admin_sessions s where s.admin_user_id = admin_users.admin_user_id and s.expires_at > now())`,
      })
      .from(schema.adminUsers)
      .orderBy(sql`${schema.adminUsers.role} desc`, schema.adminUsers.username);
    reply.send({
      viewer: request.adminSession!.username,
      accounts: rows.map((r) => ({ ...r, editable: r.role === "admin" })),
    });
  });

  app.post("/api/admin-users", async (request, reply) => {
    if (notSuperadmin(request, reply)) return;
    const body = (request.body ?? {}) as { username?: unknown; password?: unknown };
    const err = validateUsername(body.username) ?? validatePassword(body.password);
    if (err) return bad(reply, 400, "invalid", err);
    const username = body.username as string;
    if (await usernameTaken(username)) return bad(reply, 409, "username_taken", "That username is already used (removed accounts keep their username).");

    const id = randomUUID();
    const passwordHash = await argon2.hash(body.password as string, { type: argon2.argon2id });
    try {
      // Explicit columns: admin_api_role may not INSERT the role column, so the default ('admin') applies.
      await db.execute(sql`INSERT INTO admin_users (admin_user_id, username, password_hash, created_at, disabled)
                           VALUES (${id}, ${username}, ${passwordHash}, now(), false)`);
    } catch (e) {
      if (isUniqueViolation(e)) return bad(reply, 409, "username_taken", "That username is already used.");
      throw e;
    }
    await audit(request.adminSession!.adminUserId, "admin_user_created", username, ipHashOf(request), { adminUserId: id, role: "admin" });
    reply.status(201).send({ id, username, role: "admin" });
  });

  app.patch("/api/admin-users/:id", async (request, reply) => {
    if (notSuperadmin(request, reply)) return;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { username?: unknown; password?: unknown };
    const wantsName = body.username !== undefined && body.username !== null && body.username !== "";
    const wantsPassword = body.password !== undefined && body.password !== null && body.password !== "";
    if (!wantsName && !wantsPassword) return bad(reply, 400, "invalid", "Nothing to change.");
    const err = (wantsName ? validateUsername(body.username) : null) ?? (wantsPassword ? validatePassword(body.password) : null);
    if (err) return bad(reply, 400, "invalid", err);

    const user = await editableTarget(id, reply);
    if (!user) return;
    const newName = wantsName ? (body.username as string) : user.username;
    const renamed = newName !== user.username;
    if (renamed && (await usernameTaken(newName, user.adminUserId))) return bad(reply, 409, "username_taken", "That username is already used.");

    const set: { username?: string; passwordHash?: string } = {};
    if (renamed) set.username = newName;
    if (wantsPassword) set.passwordHash = await argon2.hash(body.password as string, { type: argon2.argon2id });
    if (!renamed && !wantsPassword) return reply.send({ id: user.adminUserId, username: user.username, changed: [] });

    try {
      await db.update(schema.adminUsers).set(set).where(eq(schema.adminUsers.adminUserId, user.adminUserId));
    } catch (e) {
      if (isUniqueViolation(e)) return bad(reply, 409, "username_taken", "That username is already used.");
      throw e;
    }
    // A new password ends every session opened with the old one (same as create-superadmin --reset-password).
    if (wantsPassword) await db.delete(schema.adminSessions).where(eq(schema.adminSessions.adminUserId, user.adminUserId));

    const ipHash = ipHashOf(request);
    if (renamed) await audit(request.adminSession!.adminUserId, "admin_user_renamed", newName, ipHash, { adminUserId: user.adminUserId, from: user.username });
    if (wantsPassword) await audit(request.adminSession!.adminUserId, "admin_user_password_changed", newName, ipHash, { adminUserId: user.adminUserId });
    reply.send({ id: user.adminUserId, username: newName, changed: [...(renamed ? ["username"] : []), ...(wantsPassword ? ["password"] : [])] });
  });

  for (const [action, disabled] of [["remove", true], ["restore", false]] as const) {
    app.post(`/api/admin-users/:id/${action}`, async (request, reply) => {
      if (notSuperadmin(request, reply)) return;
      const { id } = request.params as { id: string };
      const user = await editableTarget(id, reply);
      if (!user) return;
      if (user.disabled !== disabled) {
        await db.update(schema.adminUsers).set({ disabled }).where(eq(schema.adminUsers.adminUserId, user.adminUserId));
        if (disabled) await db.delete(schema.adminSessions).where(eq(schema.adminSessions.adminUserId, user.adminUserId));
        await audit(request.adminSession!.adminUserId, disabled ? "admin_user_removed" : "admin_user_restored", user.username, ipHashOf(request), { adminUserId: user.adminUserId });
      }
      reply.send({ id: user.adminUserId, username: user.username, disabled });
    });
  }
}
