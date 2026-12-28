import type { Kysely } from "kysely";
import type { Database } from "./db/schema";
import { getProfile } from "./resumes";
import type { Storage } from "./storage";

// Everything one account owns, as one JSON document: applications with their
// timelines and notes, resumes, the profile, activity and uploaded files
// (base64). Sessions and API keys are left out.
export async function exportAccount(db: Kysely<Database>, storage: Storage, userId: string) {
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
		documents: await Promise.all(
			documents.map(async (d) => {
				const body = await storage.get(d.storage_key).catch(() => null);
				return {
					id: d.id,
					applicationId: d.application_id,
					kind: d.kind,
					filename: d.filename,
					contentType: d.content_type,
					size: d.size,
					createdAt: d.created_at,
					// Null if the file is missing from storage.
					base64: body ? Buffer.from(body).toString("base64") : null,
				};
			}),
		),
		activity: activity.map((e) => ({
			applicationId: e.application_id,
			source: e.source,
			actor: e.actor,
			summary: e.summary,
			createdAt: e.created_at,
		})),
	};
}
