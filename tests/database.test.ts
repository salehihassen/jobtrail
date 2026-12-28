import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	captureApplication,
	createApplication,
	getApplication,
	listApplications,
	updateApplication,
} from "#/server/applications";
import type { AppContext } from "#/server/context";
import { testEnvironment } from "./support/database";

// The places SQLite and PostgreSQL tend to disagree: migrations from several
// replicas at once, case in text search, and how values come back (dates,
// nulls, booleans, long and non-ASCII text). CI runs this file on both.
const env = await testEnvironment("database");
Object.assign(process.env, {
	NODE_ENV: "test",
	DATABASE_URL: env.databaseUrl,
	STORAGE_DIR: `${env.dir}/files`,
	PUBLIC_URL: "http://localhost:3000",
	ALLOW_SIGNUP: "true",
});

let ctx: AppContext;
let userId: string;

beforeAll(async () => {
	const { app } = await import("#/server/context");
	ctx = await app();
	const signup = await ctx.auth.api.signUpEmail({
		body: { email: "db@example.com", password: "a-long-password", name: "Db" },
	});
	userId = signup.user.id;
});

afterAll(async () => {
	await ctx?.database.close();
	await env.cleanup();
});

describe(`database (${env.kind})`, () => {
	it("runs on the database the environment asked for", () => {
		expect(ctx.database.kind).toBe(env.kind);
	});

	// Only PostgreSQL deployments run replicas; a SQLite file belongs to one
	// process, so the app takes no lock there.
	it.skipIf(env.kind === "sqlite")(
		"lets several replicas start on an empty database at once and migrates it once",
		async () => {
			const { createContext } = await import("#/server/context");
			const { config } = await import("#/server/config");
			const fresh = await testEnvironment("replicas");
			const settings = { ...config(), DATABASE_URL: fresh.databaseUrl };
			const replicas = await Promise.all([1, 2, 3].map(() => createContext(settings)));
			try {
				const [first, ...others] = replicas;
				if (!first) throw new Error("no replicas started");
				// Each migration is recorded once, however many replicas raced to run it.
				const { rows } = await sql<{ name: string }>`select name from kysely_migration`.execute(first.db);
				const names = rows.map((row) => row.name);
				expect(names.length).toBeGreaterThan(0);
				expect(new Set(names).size).toBe(names.length);
				// And they all see what one of them writes.
				const { user } = await first.auth.api.signUpEmail({
					body: { email: "replica@example.com", password: "a-long-password", name: "Replica" },
				});
				const made = await createApplication(first.db, user.id, { company: "Shared", title: "Role", status: "saved" });
				for (const replica of others) {
					expect((await getApplication(replica.db, user.id, made.id)).company).toBe("Shared");
				}
			} finally {
				await Promise.all(replicas.map((replica) => replica.database.close()));
				await fresh.cleanup();
			}
		},
	);

	it("searches company and title without regard to case", async () => {
		await createApplication(ctx.db, userId, { company: "MegaCorp", title: "Staff Engineer", status: "saved" });
		for (const q of ["megacorp", "MEGACORP", "staff eng"]) {
			const found = await listApplications(ctx.db, userId, { q });
			expect(found.map((a) => a.company)).toContain("MegaCorp");
		}
	});

	it("returns the values it stored", async () => {
		const notes = `Ünïcödé, emoji 🚀, quotes ' " and a backslash \\\n${"x".repeat(20_000)}`;
		const created = await createApplication(ctx.db, userId, {
			company: "Zürich AG",
			title: "Ingénieur",
			status: "applied",
			date: "2026-02-28",
			notes,
			favorite: true,
		});
		const read = await getApplication(ctx.db, userId, created.id);
		expect(read.company).toBe("Zürich AG");
		expect(read.notes).toBe(notes);
		expect(read.favorite).toBe(true);
		expect(read.priority).toBeNull();
		expect(read.stageDates).toEqual({ saved: "2026-02-28", applied: "2026-02-28" });

		const updated = await updateApplication(ctx.db, userId, created.id, { favorite: false, priority: "high" });
		expect(updated.favorite).toBe(false);
		expect(updated.priority).toBe("high");
		expect(typeof updated.createdAt).toBe("string");
		expect(Number.isNaN(Date.parse(updated.updatedAt))).toBe(false);
	});

	it("records a posting once when the same capture arrives several times at once", async () => {
		// A double-clicked extension button, or a retry racing the first request.
		const url = "https://jobs.example.com/race/42";
		const results = await Promise.all(
			Array.from({ length: 8 }, () =>
				captureApplication(ctx.db, userId, { company: "Racy", title: "Engineer", url, status: "applied" }, "extension"),
			),
		);
		const ids = new Set(results.map((result) => result.application.id));
		expect(ids.size).toBe(1);
		expect(results.filter((result) => result.created)).toHaveLength(1);
		expect(await listApplications(ctx.db, userId, { url })).toHaveLength(1);
	});
});
