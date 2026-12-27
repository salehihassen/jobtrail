import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companyFromUrl } from "#/lib/job-url";
import {
	captureApplication,
	createApplication,
	deleteApplication,
	getApplication,
	listApplications,
	normalizeUrl,
	setStageDate,
	updateApplication,
} from "#/server/applications";
import type { AppContext } from "#/server/context";
import { listDocuments, UploadError, uploadDocument } from "#/server/documents";

// One throwaway SQLite database and file directory for the whole suite.
const dir = mkdtempSync(join(tmpdir(), "jobtrail-test-"));
Object.assign(process.env, {
	NODE_ENV: "test",
	DATABASE_URL: `sqlite:${join(dir, "test.db")}`,
	STORAGE_DIR: join(dir, "files"),
	PUBLIC_URL: "http://localhost:3000",
	ALLOW_SIGNUP: "true",
});

let ctx: AppContext;
let userId: string;

beforeAll(async () => {
	const { app } = await import("#/server/context");
	ctx = await app();
	const signup = await ctx.auth.api.signUpEmail({
		body: { email: "seeker@example.com", password: "a-long-password", name: "Seeker" },
	});
	userId = signup.user.id;
});

afterAll(async () => {
	await ctx?.database.close();
	rmSync(dir, { recursive: true, force: true });
});

describe("applications", () => {
	it("records the stages an application reaches", async () => {
		const created = await createApplication(ctx.db, userId, {
			company: "Acme",
			title: "Engineer",
			status: "applied",
			date: "2026-12-01",
		});
		expect(created.status).toBe("applied");
		expect(created.stageDates).toEqual({ saved: "2026-12-01", applied: "2026-12-01" });

		const moved = await updateApplication(ctx.db, userId, created.id, { status: "screen" }, "2026-12-05");
		expect(moved.stageDates.screen).toBe("2026-12-05");

		// Undoing a move: back to applied, and the screen date removed.
		await updateApplication(ctx.db, userId, created.id, { status: "applied" });
		const undone = await setStageDate(ctx.db, userId, created.id, { stage: "screen", date: null });
		expect(undone.status).toBe("applied");
		expect(undone.stageDates.screen).toBeUndefined();
	});

	it("gives board cards their timelines", async () => {
		const list = await listApplications(ctx.db, userId, { q: "acme" });
		expect(list).toHaveLength(1);
		expect(list[0]?.stageDates.applied).toBe("2026-12-01");
	});

	it("keeps one application per posting when the extension sends it twice", async () => {
		const first = await captureApplication(
			ctx.db,
			userId,
			{ company: "Globex", title: "SRE", url: "https://jobs.example.com/42?utm_source=li", status: "saved" },
			"extension",
		);
		const second = await captureApplication(
			ctx.db,
			userId,
			{
				company: "Globex",
				title: "SRE",
				url: "https://jobs.example.com/42#apply",
				status: "applied",
				location: "Remote",
			},
			"extension",
		);
		expect(first.created).toBe(true);
		expect(second.created).toBe(false);
		expect(second.application.id).toBe(first.application.id);
		expect(second.application.status).toBe("applied");
		expect(second.application.location).toBe("Remote");

		// Capturing again never moves an application backward.
		const third = await captureApplication(
			ctx.db,
			userId,
			{ company: "Globex", title: "SRE", url: "https://jobs.example.com/42", status: "saved" },
			"extension",
		);
		expect(third.application.status).toBe("applied");
	});

	it("normalizes tracking parameters out of posting URLs", () => {
		expect(normalizeUrl("https://Jobs.Example.com/42/?utm_campaign=x&gh_src=y&id=7#top")).toBe(
			"https://jobs.example.com/42/?id=7",
		);
	});

	it("keeps each person's applications to themselves", async () => {
		const [mine] = await listApplications(ctx.db, userId, { q: "acme" });
		await expect(getApplication(ctx.db, "someone-else", mine?.id ?? "")).rejects.toThrow("not found");
	});
});

describe("documents", () => {
	const pdf = new Uint8Array(Buffer.from("%PDF-1.4\n%%EOF"));

	it("attaches the resume that was sent and deletes it with the application", async () => {
		const app = await createApplication(ctx.db, userId, { company: "Initech", title: "Backend" });
		const doc = await uploadDocument(
			ctx.db,
			ctx.storage,
			userId,
			{ applicationId: app.id, kind: "resume", filename: "resume.pdf", contentType: "application/pdf" },
			pdf,
			1024 * 1024,
		);
		expect(await listDocuments(ctx.db, userId, app.id)).toEqual([doc]);

		const keys = await deleteApplication(ctx.db, userId, app.id);
		expect(keys).toHaveLength(1);
		expect(await listDocuments(ctx.db, userId, app.id)).toEqual([]);
	});

	it("refuses types and sizes it shouldn't store", async () => {
		const upload = (contentType: string, body: Uint8Array<ArrayBuffer>, max = 1024) =>
			uploadDocument(ctx.db, ctx.storage, userId, { filename: "x", contentType }, body, max);
		await expect(upload("text/html", pdf)).rejects.toBeInstanceOf(UploadError);
		await expect(upload("application/pdf", new Uint8Array(0))).rejects.toThrow("empty");
		await expect(upload("application/pdf", new Uint8Array(2048))).rejects.toThrow("up to");
	});
});

describe("REST API", () => {
	const call = async (path: string, init: RequestInit = {}) => {
		const { handleRest } = await import("#/server/rest");
		return handleRest(new Request(`http://localhost:3000/api/v1/${path}`, init));
	};

	it("rejects requests without a valid key", async () => {
		expect((await call("applications")).status).toBe(401);
		expect((await call("applications", { headers: { authorization: "Bearer jt_nope" } })).status).toBe(401);
	});

	it("tracks an application with an API key", async () => {
		const { key } = await ctx.auth.api.createApiKey({ body: { name: "test", userId } });
		const headers = {
			authorization: `Bearer ${key}`,
			"content-type": "application/json",
			"x-jobtrail-client": "extension",
		};
		const body = JSON.stringify({
			company: "Hooli",
			title: "Frontend",
			url: "https://hooli.example/jobs/1",
			status: "applied",
		});

		const created = await call("applications/capture", { method: "POST", headers, body });
		expect(created.status).toBe(201);
		const { application } = (await created.json()) as { application: { source: string; status: string } };
		expect(application).toMatchObject({ source: "extension", status: "applied" });

		const again = await call("applications/capture", { method: "POST", headers, body });
		expect(again.status).toBe(200);

		const invalid = await call("applications", { method: "POST", headers, body: JSON.stringify({ company: "" }) });
		expect(invalid.status).toBe(400);
	});
});

describe("company from URL", () => {
	it.each([
		["https://boards.greenhouse.io/acme-robotics/jobs/1", "Acme Robotics"],
		["https://jobs.lever.co/northwind/abc", "Northwind"],
		["https://jobs.ashbyhq.com/globex/123", "Globex"],
		["https://initech.wd5.myworkdayjobs.com/en-US/careers/job/1", "Initech"],
		["https://careers.umbrella.com/jobs/9", "Umbrella"],
	])("%s → %s", (url, company) => {
		expect(companyFromUrl(url)).toBe(company);
	});

	it("leaves job aggregators alone", () => {
		expect(companyFromUrl("https://www.linkedin.com/jobs/view/123")).toBeNull();
		expect(companyFromUrl("not a url")).toBeNull();
	});
});
