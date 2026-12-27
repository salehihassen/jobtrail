import type { Kysely } from "kysely";
import { type Stage, stages, today } from "#/lib/domain";
import { listActivity } from "./activity";
import { listApplications } from "./applications";
import type { Database } from "./db/schema";

type DB = Kysely<Database>;

const day = 86_400_000;
const daysSince = (date: string, now: string) => Math.round((Date.parse(now) - Date.parse(date)) / day);

// Where the job search stands and what needs doing next: postings nobody has
// triaged yet, and applications that have gone quiet. Agents start here.
export async function getOverview(db: DB, userId: string) {
	const active = await listApplications(db, userId);
	const now = today();
	const counts = Object.fromEntries(stages.map((stage) => [stage, 0])) as Record<Stage, number>;
	for (const application of active) counts[application.status]++;

	const brief = (a: (typeof active)[number]) => ({
		id: a.id,
		company: a.company,
		title: a.title,
		status: a.status,
		priority: a.priority,
		favorite: a.favorite,
	});

	const untriaged = active.filter((a) => a.status === "saved" && !a.priority);
	// Applied with no answer after two weeks, or an open process with no news for three.
	const quiet = active.flatMap((a) => {
		const since = a.stageDates[a.status] ?? a.updatedAt.slice(0, 10);
		const days = daysSince(since, now);
		const limit = a.status === "applied" ? 14 : 21;
		if (!["applied", "screen", "interviewing"].includes(a.status) || days < limit) return [];
		return [{ ...brief(a), daysInStage: days }];
	});

	return {
		today: now,
		counts,
		untriaged: { count: untriaged.length, items: untriaged.slice(0, 25).map(brief) },
		highPrioritySaved: active.filter((a) => a.status === "saved" && a.priority === "high").map(brief),
		needsFollowUp: quiet.sort((a, b) => b.daysInStage - a.daysInStage),
		recentActivity: (await listActivity(db, userId, { limit: 10 })).map((entry) => ({
			at: entry.createdAt,
			by: entry.actor ?? entry.source,
			summary: entry.summary,
			applicationId: entry.applicationId,
		})),
	};
}
