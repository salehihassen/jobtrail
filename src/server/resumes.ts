import type { Kysely } from "kysely";
import type { z } from "zod";
import { type Profile, profileSchema, type ResumeSource, resumeInput } from "#/lib/domain";
import { NotFoundError } from "./applications";
import type { Database, ResumeRow } from "./db/schema";

type DB = Kysely<Database>;

function toResume(row: ResumeRow) {
	return {
		id: row.id,
		applicationId: row.application_id,
		name: row.name,
		content: row.content,
		source: row.source,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}
export type Resume = ReturnType<typeof toResume>;

// Base resumes have no application; tailored versions belong to one.
export async function listResumes(
	db: DB,
	userId: string,
	filter: { applicationId?: string; base?: boolean } = {},
): Promise<Resume[]> {
	let query = db.selectFrom("resume").selectAll().where("user_id", "=", userId).orderBy("updated_at", "desc");
	if (filter.applicationId) query = query.where("application_id", "=", filter.applicationId);
	else if (filter.base) query = query.where("application_id", "is", null);
	return (await query.execute()).map(toResume);
}

export async function getResume(db: DB, userId: string, id: string): Promise<Resume> {
	const row = await db
		.selectFrom("resume")
		.selectAll()
		.where("id", "=", id)
		.where("user_id", "=", userId)
		.executeTakeFirst();
	if (!row) throw new NotFoundError("Resume");
	return toResume(row);
}

export async function saveResume(
	db: DB,
	userId: string,
	input: z.input<typeof resumeInput>,
	id?: string,
	source?: ResumeSource,
): Promise<Resume> {
	const data = resumeInput.parse(input);
	const now = new Date().toISOString();
	if (data.applicationId) {
		const owned = await db
			.selectFrom("application")
			.select("id")
			.where("id", "=", data.applicationId)
			.where("user_id", "=", userId)
			.executeTakeFirst();
		if (!owned) throw new NotFoundError();
	}
	if (id) {
		const result = await db
			.updateTable("resume")
			.set({ name: data.name, content: data.content, updated_at: now })
			.where("id", "=", id)
			.where("user_id", "=", userId)
			.executeTakeFirst();
		if (Number(result.numUpdatedRows) === 0) throw new NotFoundError("Resume");
		return getResume(db, userId, id);
	}
	const newId = crypto.randomUUID();
	await db
		.insertInto("resume")
		.values({
			id: newId,
			user_id: userId,
			application_id: data.applicationId ?? null,
			name: data.name,
			content: data.content,
			source: source ?? data.source,
			created_at: now,
			updated_at: now,
		})
		.execute();
	return getResume(db, userId, newId);
}

export async function deleteResume(db: DB, userId: string, id: string): Promise<void> {
	const result = await db.deleteFrom("resume").where("id", "=", id).where("user_id", "=", userId).executeTakeFirst();
	if (Number(result.numDeletedRows) === 0) throw new NotFoundError("Resume");
}

export async function getProfile(db: DB, userId: string): Promise<Profile> {
	const row = await db.selectFrom("profile").select("data").where("user_id", "=", userId).executeTakeFirst();
	if (!row) return profileSchema.parse({});
	const parsed = profileSchema.safeParse(JSON.parse(row.data));
	return parsed.success ? parsed.data : profileSchema.parse({});
}

export async function saveProfile(db: DB, userId: string, input: unknown): Promise<Profile> {
	const profile = profileSchema.parse(input);
	const data = JSON.stringify(profile);
	const updated_at = new Date().toISOString();
	await db
		.insertInto("profile")
		.values({ user_id: userId, data, updated_at })
		.onConflict((oc) => oc.column("user_id").doUpdateSet({ data, updated_at }))
		.execute();
	return profile;
}
