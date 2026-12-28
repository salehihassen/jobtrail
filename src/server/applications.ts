import { type Kysely, PostgresAdapter, sql, type Transaction } from "kysely";
import { z } from "zod";
import {
	type ApplicationInput,
	type ApplicationPatch,
	applicationInput,
	applicationPatch,
	type ListFilter,
	listFilter,
	type Source,
	type Stage,
	stageDateInput,
	today,
} from "#/lib/domain";
import type { ApplicationRow, Database } from "./db/schema";

type DB = Kysely<Database>;
type Trx = Transaction<Database>;

export class NotFoundError extends Error {
	constructor(what = "Application") {
		super(`${what} not found`);
	}
}

function toApplication(row: ApplicationRow, stageDates: Partial<Record<Stage, string>> = {}) {
	return {
		id: row.id,
		company: row.company,
		title: row.title,
		location: row.location,
		jobType: row.job_type,
		salary: row.salary,
		url: row.url,
		description: row.description,
		notes: row.notes,
		status: row.status,
		favorite: row.favorite === 1,
		priority: row.priority,
		archived: row.archived === 1,
		source: row.source,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		stageDates,
	};
}
export type Application = ReturnType<typeof toApplication>;
// The fields a board card needs; descriptions can be long.
export type ApplicationSummary = Omit<Application, "description" | "notes">;

export async function listApplications(db: DB, userId: string, filter: ListFilter = {}): Promise<ApplicationSummary[]> {
	const { archived, q, status, url, priority, untriaged } = listFilter.parse(filter);
	let query = db
		.selectFrom("application")
		.select([
			"id",
			"company",
			"title",
			"location",
			"job_type",
			"salary",
			"url",
			"status",
			"favorite",
			"priority",
			"archived",
			"source",
			"created_at",
			"updated_at",
		])
		.where("user_id", "=", userId)
		.where("archived", "=", archived ? 1 : 0)
		.orderBy("updated_at", "desc");
	if (status) query = query.where("status", "=", status);
	if (url) query = query.where("url", "=", normalizeUrl(url));
	if (priority) query = query.where("priority", "=", priority);
	if (untriaged) query = query.where("priority", "is", null).where("status", "=", "saved");
	if (q) {
		const like = `%${q.toLowerCase()}%`;
		query = query.where((eb) =>
			eb.or([
				eb(eb.fn("lower", ["company"]), "like", eb.val(like)),
				eb(eb.fn("lower", ["title"]), "like", eb.val(like)),
			]),
		);
	}
	const rows = await query.execute();
	// One extra query gives every card its timeline (for the progress meter).
	const stageRows = rows.length
		? await db
				.selectFrom("application_stage")
				.innerJoin("application", "application.id", "application_stage.application_id")
				.select(["application_stage.application_id as id", "application_stage.stage", "application_stage.date"])
				.where("application.user_id", "=", userId)
				.where("application.archived", "=", archived ? 1 : 0)
				.execute()
		: [];
	const timelines = new Map<string, Partial<Record<Stage, string>>>();
	for (const row of stageRows) {
		const timeline = timelines.get(row.id) ?? {};
		timeline[row.stage] = row.date;
		timelines.set(row.id, timeline);
	}
	return rows.map(({ job_type, created_at, updated_at, favorite, archived, ...rest }) => ({
		...rest,
		jobType: job_type,
		favorite: favorite === 1,
		archived: archived === 1,
		createdAt: created_at,
		updatedAt: updated_at,
		stageDates: timelines.get(rest.id) ?? {},
	}));
}

export async function getApplication(db: DB, userId: string, id: string): Promise<Application> {
	const row = await db
		.selectFrom("application")
		.selectAll()
		.where("id", "=", id)
		.where("user_id", "=", userId)
		.executeTakeFirst();
	if (!row) throw new NotFoundError();
	const stages = await db
		.selectFrom("application_stage")
		.select(["stage", "date"])
		.where("application_id", "=", id)
		.execute();
	return toApplication(row, Object.fromEntries(stages.map((s) => [s.stage, s.date])));
}

// Strips the parts of a job URL that change between visits (tracking
// parameters, fragments) so the same posting is recognized again.
export function normalizeUrl(raw: string): string {
	try {
		const url = new URL(raw);
		url.hash = "";
		for (const key of [...url.searchParams.keys()]) {
			if (/^(utm_|gh_src$|ref$|source$|src$|trk|refId$|trackingId$)/i.test(key)) url.searchParams.delete(key);
		}
		url.hostname = url.hostname.toLowerCase();
		return url.toString().replace(/\/$/, "");
	} catch {
		return raw.trim();
	}
}

export async function createApplication(
	db: DB,
	userId: string,
	input: ApplicationInput,
	source: Source = "manual",
): Promise<Application> {
	const data = applicationInput.parse(input);
	const id = await db.transaction().execute((trx) => insertApplication(trx, userId, data, source));
	return getApplication(db, userId, id);
}

async function insertApplication(
	trx: Trx,
	userId: string,
	data: z.output<typeof applicationInput>,
	source: Source,
): Promise<string> {
	const now = new Date().toISOString();
	const id = crypto.randomUUID();
	const date = data.date ?? today();
	await trx
		.insertInto("application")
		.values({
			id,
			user_id: userId,
			company: data.company,
			title: data.title,
			location: data.location,
			job_type: data.jobType,
			salary: data.salary,
			url: data.url ? normalizeUrl(data.url) : null,
			description: data.description,
			notes: data.notes ?? "",
			status: data.status,
			favorite: data.favorite ? 1 : 0,
			priority: data.priority ?? null,
			archived: 0,
			source,
			created_at: now,
			updated_at: now,
		})
		.execute();
	const stageRows: { application_id: string; stage: Stage; date: string }[] = [
		{ application_id: id, stage: "saved", date },
	];
	if (data.status !== "saved") stageRows.push({ application_id: id, stage: data.status, date });
	await trx.insertInto("application_stage").values(stageRows).execute();
	return id;
}

// For the extension and agents: one application per posting. Re-sending a
// posting updates it and only ever moves its status forward from saved.
export async function captureApplication(
	db: DB,
	userId: string,
	input: ApplicationInput,
	source: Source,
): Promise<{ application: Application; created: boolean }> {
	const data = applicationInput.parse(input);
	if (!data.url) return { application: await createApplication(db, userId, data, source), created: true };
	const url = normalizeUrl(data.url);

	// Look up the posting and add it in one transaction, so the same capture
	// sent twice at once (a double click, a retry) still makes one application.
	// SQLite runs one transaction at a time, which is enough there; PostgreSQL
	// replicas also take a lock on this account and URL until the transaction ends.
	const found = await db.transaction().execute(async (trx) => {
		if (trx.getExecutor().adapter instanceof PostgresAdapter) {
			await sql`select pg_advisory_xact_lock(hashtextextended(${`capture:${userId}:${url}`}, 0))`.execute(trx);
		}
		const existing = await trx
			.selectFrom("application")
			.select(["id", "status"])
			.where("user_id", "=", userId)
			.where("url", "=", url)
			.where("archived", "=", 0)
			.executeTakeFirst();
		return existing ?? { id: await insertApplication(trx, userId, data, source), status: null };
	});
	if (found.status === null) return { application: await getApplication(db, userId, found.id), created: true };
	const existing = found;

	const patch: ApplicationPatch = {};
	for (const key of ["location", "jobType", "salary", "description"] as const) {
		if (data[key]) patch[key] = data[key];
	}
	if (existing.status === "saved" && data.status !== "saved") patch.status = data.status;
	const application = await updateApplication(db, userId, existing.id, patch, data.date);
	return { application, created: false };
}

export async function updateApplication(
	db: DB,
	userId: string,
	id: string,
	patch: ApplicationPatch,
	date: string = today(),
): Promise<Application> {
	const data = applicationPatch.parse(patch);
	await db.transaction().execute(async (trx) => {
		const current = await trx
			.selectFrom("application")
			.select(["status"])
			.where("id", "=", id)
			.where("user_id", "=", userId)
			.executeTakeFirst();
		if (!current) throw new NotFoundError();
		await trx
			.updateTable("application")
			.set({
				company: data.company,
				title: data.title,
				location: data.location,
				job_type: data.jobType,
				salary: data.salary,
				url: data.url === undefined ? undefined : data.url && normalizeUrl(data.url),
				description: data.description,
				notes: data.notes,
				status: data.status,
				favorite: data.favorite === undefined ? undefined : data.favorite ? 1 : 0,
				priority: data.priority,
				archived: data.archived === undefined ? undefined : data.archived ? 1 : 0,
				updated_at: new Date().toISOString(),
			})
			.where("id", "=", id)
			.execute();
		// Moving to a stage records when, unless the timeline already has it.
		if (data.status && data.status !== current.status) {
			await trx
				.insertInto("application_stage")
				.values({ application_id: id, stage: data.status, date })
				.onConflict((oc) => oc.columns(["application_id", "stage"]).doNothing())
				.execute();
		}
	});
	return getApplication(db, userId, id);
}

// Adds a dated, signed entry to the end of an application's notes, so what an
// agent writes never replaces what the job seeker wrote.
export async function appendNote(
	db: DB,
	userId: string,
	id: string,
	text: string,
	author: string,
	date: string = today(),
): Promise<Application> {
	const body = text.trim();
	if (!body) throw new z.ZodError([{ code: "custom", message: "Write the note", path: ["note"], input: text }]);
	const current = await getApplication(db, userId, id);
	const entry = `${date} · ${author}\n${body}`;
	const notes = current.notes.trim() ? `${current.notes.trimEnd()}\n\n${entry}` : entry;
	if (notes.length > 100_000)
		throw new z.ZodError([{ code: "custom", message: "The notes are full", path: ["note"], input: text }]);
	return updateApplication(db, userId, id, { notes });
}

export async function setStageDate(db: DB, userId: string, id: string, input: unknown): Promise<Application> {
	const { stage, date } = stageDateInput.parse(input);
	await getApplication(db, userId, id);
	if (date === null) {
		await db.deleteFrom("application_stage").where("application_id", "=", id).where("stage", "=", stage).execute();
	} else {
		await db
			.insertInto("application_stage")
			.values({ application_id: id, stage, date })
			.onConflict((oc) => oc.columns(["application_id", "stage"]).doUpdateSet({ date }))
			.execute();
	}
	return getApplication(db, userId, id);
}

// Returns the storage keys of the deleted application's files, which the
// caller removes once the rows are gone.
export async function deleteApplication(db: DB, userId: string, id: string): Promise<string[]> {
	return db.transaction().execute(async (trx) => {
		const row = await trx
			.selectFrom("application")
			.select("id")
			.where("id", "=", id)
			.where("user_id", "=", userId)
			.executeTakeFirst();
		if (!row) throw new NotFoundError();
		const documents = await trx.selectFrom("document").select("storage_key").where("application_id", "=", id).execute();
		await trx.deleteFrom("application_stage").where("application_id", "=", id).execute();
		await trx.deleteFrom("activity").where("application_id", "=", id).execute();
		await trx.deleteFrom("document").where("application_id", "=", id).execute();
		await trx.deleteFrom("resume").where("application_id", "=", id).execute();
		await trx.deleteFrom("application").where("id", "=", id).execute();
		return documents.map((d) => d.storage_key);
	});
}

export async function stageCounts(db: DB, userId: string) {
	const rows = await db
		.selectFrom("application")
		.select(["status", "archived", (eb) => eb.fn.countAll<number | string>().as("n")])
		.where("user_id", "=", userId)
		.groupBy(["status", "archived"])
		.execute();
	let active = 0;
	let archived = 0;
	for (const row of rows) {
		if (row.archived === 1) archived += Number(row.n);
		else active += Number(row.n);
	}
	return { active, archived };
}
