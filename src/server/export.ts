import type { Kysely } from "kysely";
import type { Database } from "./db/schema";
import { getProfile } from "./resumes";
import type { Storage } from "./storage";

// Everything one account owns, as one JSON document: applications with their
// timelines and notes, resumes, the profile, activity and uploaded files
// (base64). Sessions and API keys are left out.
//
// exportAccount gathers everything but the file contents; exportStream
// writes the document, reading files one at a time so memory stays at about
// one file however many there are.
export async function exportAccount(db: Kysely<Database>, userId: string) {
	const [applications, stages, resumes, documents, activity, profile] = await Promise.all([
		db.selectFrom("application").selectAll().where("user_id", "=", userId).orderBy("created_at").execute(),
		db
			.selectFrom("application_stage")
			.innerJoin("application", "application.id", "application_stage.application_id")
			.select(["application_stage.application_id", "application_stage.stage", "application_stage.date"])
			.where("application.user_id", "=", userId)
			.execute(),
		db.selectFrom("resume").selectAll().where("user_id", "=", userId).orderBy("created_at").execute(),
		db.selectFrom("document").selectAll().where("user_id", "=", userId).orderBy("created_at").execute(),
		db.selectFrom("activity").selectAll().where("user_id", "=", userId).orderBy("created_at").execute(),
		getProfile(db, userId),
	]);

	const timeline = new Map<string, Record<string, string>>();
	for (const { application_id, stage, date } of stages) {
		timeline.set(application_id, { ...timeline.get(application_id), [stage]: date });
	}

	return {
		format: "jobtrail-export",
		version: 1,
		exportedAt: new Date().toISOString(),
		profile,
		applications: applications.map((a) => ({
			id: a.id,
			company: a.company,
			title: a.title,
			location: a.location,
			jobType: a.job_type,
			salary: a.salary,
			url: a.url,
			description: a.description,
			notes: a.notes,
			status: a.status,
			stageDates: timeline.get(a.id) ?? {},
			favorite: a.favorite === 1,
			priority: a.priority,
			archived: a.archived === 1,
			source: a.source,
			createdAt: a.created_at,
			updatedAt: a.updated_at,
		})),
		resumes: resumes.map((r) => ({
			id: r.id,
			applicationId: r.application_id,
			name: r.name,
			content: r.content,
			source: r.source,
			createdAt: r.created_at,
			updatedAt: r.updated_at,
		})),
		activity: activity.map((e) => ({
			applicationId: e.application_id,
			source: e.source,
			actor: e.actor,
			summary: e.summary,
			createdAt: e.created_at,
		})),
		// Last, so exportStream can append each file's contents after the rest.
		documents: documents.map((d) => ({
			id: d.id,
			applicationId: d.application_id,
			kind: d.kind,
			filename: d.filename,
			contentType: d.content_type,
			// bigint: a string from PostgreSQL, a number from SQLite.
			size: Number(d.size),
			createdAt: d.created_at,
			storageKey: d.storage_key,
		})),
	};
}

export type AccountExport = Omit<Awaited<ReturnType<typeof exportAccount>>, "documents"> & {
	documents: (Omit<Awaited<ReturnType<typeof exportAccount>>["documents"][number], "storageKey"> & {
		// Null when the file is missing from storage.
		base64: string | null;
	})[];
};

// The export as a stream of JSON text. Metadata is read before the first
// byte, so a database error still fails the request; a storage error while
// reading a file aborts the stream, leaving an incomplete download rather
// than a file that looks complete.
export async function exportStream(db: Kysely<Database>, storage: Storage, userId: string) {
	const { documents, ...rest } = await exportAccount(db, userId);
	const encoder = new TextEncoder();
	const head = JSON.stringify(rest, null, 2).replace(/\n}$/, ',\n  "documents": [');
	let next = 0;
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(encoder.encode(head));
		},
		async pull(controller) {
			const doc = documents[next];
			if (!doc) {
				controller.enqueue(encoder.encode(`${documents.length ? "\n" : ""}  ]\n}\n`));
				controller.close();
				return;
			}
			const { storageKey, ...info } = doc;
			const body = await storage.get(storageKey);
			const entry = { ...info, base64: body ? Buffer.from(body).toString("base64") : null };
			controller.enqueue(encoder.encode(`${next === 0 ? "\n" : ",\n"}    ${JSON.stringify(entry)}`));
			next++;
		},
	});
}
