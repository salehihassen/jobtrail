import type { Kysely } from "kysely";
import type { Source } from "#/lib/domain";
import type { Database } from "./db/schema";

type DB = Kysely<Database>;

// A log of what agents, scripts and the browser extension changed, shown on
// each application and in Settings, so people can trust what ran unattended.

export interface Actor {
	source: Source;
	// The API key's name, such as "Claude Code on my laptop".
	name: string | null;
}

export const actorLabel = (actor: Actor) =>
	actor.name ?? { agent: "An agent", extension: "The browser extension", api: "A script", manual: "You" }[actor.source];

export async function logActivity(
	db: DB,
	userId: string,
	actor: Actor,
	summary: string,
	applicationId: string | null = null,
): Promise<void> {
	await db
		.insertInto("activity")
		.values({
			id: crypto.randomUUID(),
			user_id: userId,
			application_id: applicationId,
			source: actor.source,
			actor: actor.name,
			summary: summary.slice(0, 500),
			created_at: new Date().toISOString(),
		})
		.execute();
}

export async function listActivity(db: DB, userId: string, filter: { applicationId?: string; limit?: number } = {}) {
	let query = db
		.selectFrom("activity")
		.leftJoin("application", "application.id", "activity.application_id")
		.select([
			"activity.id",
			"activity.application_id as applicationId",
			"activity.source",
			"activity.actor",
			"activity.summary",
			"activity.created_at as createdAt",
			"application.company",
			"application.title",
		])
		.where("activity.user_id", "=", userId)
		.orderBy("activity.created_at", "desc")
		.limit(Math.min(filter.limit ?? 50, 200));
	if (filter.applicationId) query = query.where("activity.application_id", "=", filter.applicationId);
	return query.execute();
}
export type ActivityEntry = Awaited<ReturnType<typeof listActivity>>[number];
