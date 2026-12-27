import { type Kysely, sql } from "kysely";
import { z } from "zod";
import { type Role, roles } from "#/lib/domain";
import type { Database } from "./db/schema";
import type { Storage } from "./storage";

type DB = Kysely<Database>;

// One instance, many people. Every row of tracker data belongs to one
// account; admins can invite people and remove accounts, but never see
// anyone else's applications, resumes or files.

export class PeopleError extends Error {}

const inviteDays = 7;

const hash = async (token: string) =>
	Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("hex");

export async function countUsers(db: DB): Promise<number> {
	const { rows } = await sql<{ n: number | string }>`select count(*) as n from "user"`.execute(db);
	return Number(rows[0]?.n ?? 0);
}

// Called once an account exists. The first account on an instance, or the
// first after every admin left, becomes an admin.
export async function addMember(db: DB, userId: string, role: Role = "member"): Promise<Role> {
	const admin = await db.selectFrom("member").select("user_id").where("role", "=", "admin").executeTakeFirst();
	const granted: Role = admin ? role : "admin";
	await db
		.insertInto("member")
		.values({ user_id: userId, role: granted, created_at: new Date().toISOString() })
		.onConflict((oc) => oc.column("user_id").doNothing())
		.execute();
	return granted;
}

export async function roleOf(db: DB, userId: string): Promise<Role> {
	const row = await db.selectFrom("member").select("role").where("user_id", "=", userId).executeTakeFirst();
	return row?.role ?? (await addMember(db, userId));
}

export async function listMembers(db: DB) {
	const { rows } = await sql<{
		id: string;
		name: string;
		email: string;
		joined: string | Date;
		role: Role | null;
		applications: number | string;
	}>`select u.id, u.name, u.email, u."createdAt" as joined, m.role,
		(select count(*) from application a where a.user_id = u.id) as applications
		from "user" u left join member m on m.user_id = u.id
		order by u."createdAt"`.execute(db);
	return rows.map((row) => ({
		id: row.id,
		name: row.name,
		email: row.email,
		joined: new Date(row.joined).toISOString(),
		role: row.role ?? "member",
		applications: Number(row.applications),
	}));
}

async function adminCount(db: DB) {
	const row = await db
		.selectFrom("member")
		.select((eb) => eb.fn.countAll<number | string>().as("n"))
		.where("role", "=", "admin")
		.executeTakeFirst();
	return Number(row?.n ?? 0);
}

export async function setRole(db: DB, userId: string, role: Role): Promise<void> {
	const next = z.enum(roles).parse(role);
	const current = await roleOf(db, userId);
	if (current === "admin" && next !== "admin" && (await adminCount(db)) <= 1) {
		throw new PeopleError("Make someone else an admin first. An instance always needs one.");
	}
	await db.updateTable("member").set({ role: next }).where("user_id", "=", userId).execute();
}

// Deletes an account and everything it owns: tracker data, files, sessions
// and API keys.
export async function removeAccount(db: DB, storage: Storage, userId: string): Promise<void> {
	if ((await roleOf(db, userId)) === "admin" && (await adminCount(db)) <= 1) {
		throw new PeopleError("This is the only admin. Make someone else an admin first.");
	}
	const files = await db.selectFrom("document").select("storage_key").where("user_id", "=", userId).execute();
	await db.transaction().execute(async (trx) => {
		const owned = trx.selectFrom("application").select("id").where("user_id", "=", userId);
		await trx.deleteFrom("application_stage").where("application_id", "in", owned).execute();
		await trx.deleteFrom("activity").where("user_id", "=", userId).execute();
		await trx.deleteFrom("document").where("user_id", "=", userId).execute();
		await trx.deleteFrom("resume").where("user_id", "=", userId).execute();
		await trx.deleteFrom("application").where("user_id", "=", userId).execute();
		await trx.deleteFrom("profile").where("user_id", "=", userId).execute();
		await trx.deleteFrom("invite").where("created_by", "=", userId).where("used_at", "is", null).execute();
		await trx.deleteFrom("member").where("user_id", "=", userId).execute();
		await sql`delete from apikey where "referenceId" = ${userId}`.execute(trx);
		await sql`delete from session where "userId" = ${userId}`.execute(trx);
		await sql`delete from account where "userId" = ${userId}`.execute(trx);
		await sql`delete from "user" where id = ${userId}`.execute(trx);
	});
	await Promise.allSettled(files.map((file) => storage.delete(file.storage_key)));
}

export const inviteInput = z.object({
	email: z
		.email()
		.max(200)
		.nullish()
		.or(z.literal("").transform(() => null))
		.transform((value) => value?.toLowerCase() ?? null),
	role: z.enum(roles).default("member"),
});

export async function createInvite(db: DB, createdBy: string, input: z.input<typeof inviteInput>) {
	const data = inviteInput.parse(input);
	const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
	const now = new Date();
	const row = {
		id: crypto.randomUUID(),
		token_hash: await hash(token),
		created_by: createdBy,
		email: data.email,
		role: data.role,
		expires_at: new Date(now.getTime() + inviteDays * 86_400_000).toISOString(),
		used_at: null,
		used_by: null,
		created_at: now.toISOString(),
	};
	await db.insertInto("invite").values(row).execute();
	return { id: row.id, token, email: row.email, role: row.role, expiresAt: row.expires_at };
}

export async function listInvites(db: DB) {
	const rows = await db
		.selectFrom("invite")
		.select(["id", "email", "role", "expires_at", "created_at"])
		.where("used_at", "is", null)
		.where("expires_at", ">", new Date().toISOString())
		.orderBy("created_at", "desc")
		.execute();
	return rows.map((row) => ({
		id: row.id,
		email: row.email,
		role: row.role,
		expiresAt: row.expires_at,
		createdAt: row.created_at,
	}));
}

export async function revokeInvite(db: DB, id: string): Promise<void> {
	await db.deleteFrom("invite").where("id", "=", id).where("used_at", "is", null).execute();
}

// For the sign-up page: whether a link still works, and who sent it.
export async function describeInvite(db: DB, token: string) {
	const row = await db
		.selectFrom("invite")
		.select(["email", "created_by", "expires_at", "used_at"])
		.where("token_hash", "=", await hash(token))
		.executeTakeFirst();
	if (!row || row.used_at || row.expires_at <= new Date().toISOString()) return null;
	const { rows } = await sql<{ name: string }>`select name from "user" where id = ${row.created_by}`.execute(db);
	return { email: row.email, invitedBy: rows[0]?.name ?? "The admin" };
}

// Uses up an invite for one sign-up. Atomic, so a link can't be used twice.
export async function claimInvite(db: DB, token: string, email: string): Promise<Role> {
	const tokenHash = await hash(token);
	const row = await db
		.selectFrom("invite")
		.select(["id", "email", "role"])
		.where("token_hash", "=", tokenHash)
		.where("used_at", "is", null)
		.where("expires_at", ">", new Date().toISOString())
		.executeTakeFirst();
	if (!row) throw new PeopleError("This invite link has expired or was already used. Ask for a new one.");
	if (row.email && row.email !== email.toLowerCase()) {
		throw new PeopleError(`This invite is for ${row.email}. Sign up with that address.`);
	}
	const result = await db
		.updateTable("invite")
		.set({ used_at: new Date().toISOString() })
		.where("id", "=", row.id)
		.where("used_at", "is", null)
		.executeTakeFirst();
	if (Number(result.numUpdatedRows) === 0) throw new PeopleError("This invite link was just used. Ask for a new one.");
	return row.role;
}

// Records who used the invite and returns the role it grants.
export async function finishInvite(db: DB, token: string, userId: string): Promise<Role> {
	const tokenHash = await hash(token);
	await db.updateTable("invite").set({ used_by: userId }).where("token_hash", "=", tokenHash).execute();
	const row = await db.selectFrom("invite").select("role").where("token_hash", "=", tokenHash).executeTakeFirst();
	return row?.role ?? "member";
}
