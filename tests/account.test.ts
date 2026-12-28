import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApplication, updateApplication } from "#/server/applications";
import type { AppContext } from "#/server/context";
import { uploadDocument } from "#/server/documents";
import type { AccountExport } from "#/server/export";
import { createInvite } from "#/server/members";
import { saveProfile, saveResume } from "#/server/resumes";
import { testEnvironment } from "./support/database";

// Account self-service: password resets by link (Jobtrail sends no email),
// changing a password, and exporting everything an account owns.
const env = await testEnvironment("account");
Object.assign(process.env, {
	NODE_ENV: "test",
	DATABASE_URL: env.databaseUrl,
	STORAGE_DIR: join(env.dir, "files"),
	PUBLIC_URL: "http://localhost:3000",
	ALLOW_SIGNUP: "false",
});

let ctx: AppContext;
let admin: string;
let member: string;

const signIn = (email: string, password: string) =>
	ctx.auth.api.signInEmail({ body: { email, password }, asResponse: true });
const cookieOf = (response: Response) => response.headers.get("set-cookie")?.split(";")[0] ?? "";
const readExport = async (userId: string): Promise<AccountExport> => {
	const { exportStream } = await import("#/server/export");
	return JSON.parse(await new Response(await exportStream(ctx.db, ctx.storage, userId)).text());
};

beforeAll(async () => {
	const { app } = await import("#/server/context");
	ctx = await app();
	admin = (
		await ctx.auth.api.signUpEmail({ body: { email: "admin@example.com", password: "a-long-password", name: "Admin" } })
	).user.id;
	const invite = await createInvite(ctx.db, admin, { role: "member" });
	member = (
		await ctx.auth.api.signUpEmail({
			body: { email: "member@example.com", password: "a-long-password", name: "Member" },
			headers: new Headers({ "x-jobtrail-invite": invite.token }),
		})
	).user.id;
});

afterAll(async () => {
	await ctx?.database.close();
	await env.cleanup();
});

describe("password reset links", () => {
	it("lets an admin's link set a new password once and signs the person out everywhere", async () => {
		const { createResetLink } = await import("#/server/passwords");
		const before = await signIn("member@example.com", "a-long-password");
		expect(before.status).toBe(200);
		const oldSession = cookieOf(before);

		const link = await createResetLink(ctx, member);
		expect(link.email).toBe("member@example.com");
		const url = new URL(link.url);
		expect(`${url.origin}${url.pathname}`).toBe("http://localhost:3000/reset-password");
		const token = url.searchParams.get("token") ?? "";
		expect(token.length).toBeGreaterThan(10);

		await ctx.auth.api.resetPassword({ body: { token, newPassword: "a-brand-new-password" } });
		expect((await signIn("member@example.com", "a-long-password")).status).toBe(401);
		expect((await signIn("member@example.com", "a-brand-new-password")).status).toBe(200);
		expect(await ctx.auth.api.getSession({ headers: new Headers({ cookie: oldSession }) })).toBeNull();

		// Used up.
		await expect(
			ctx.auth.api.resetPassword({ body: { token, newPassword: "yet-another-password" } }),
		).rejects.toThrow();
	});

	it("hands no link to a reset requested outside an admin's request", async () => {
		const response = await ctx.auth.api.requestPasswordReset({
			body: { email: "admin@example.com" },
			asResponse: true,
		});
		// Better Auth answers the same either way, so this reveals nothing, and
		// the token never leaves the server.
		expect(response.status).toBe(200);
		expect(await response.text()).not.toMatch(/token=/);
		expect((await signIn("admin@example.com", "a-long-password")).status).toBe(200);
	});

	it("keeps only the newest link working, and none once the password changes", async () => {
		const { createResetLink } = await import("#/server/passwords");
		const tokenOf = (url: string) => new URL(url).searchParams.get("token") ?? "";
		const first = tokenOf((await createResetLink(ctx, member)).url);
		const second = tokenOf((await createResetLink(ctx, member)).url);
		await expect(
			ctx.auth.api.resetPassword({ body: { token: first, newPassword: "first-link-password" } }),
		).rejects.toThrow();

		// Changing the password another way retires the outstanding link too.
		const session = cookieOf(await signIn("member@example.com", "a-brand-new-password"));
		await ctx.auth.api.changePassword({
			body: { currentPassword: "a-brand-new-password", newPassword: "member-changed-password" },
			headers: new Headers({ cookie: session }),
		});
		await expect(
			ctx.auth.api.resetPassword({ body: { token: second, newPassword: "second-link-password" } }),
		).rejects.toThrow();
		expect((await signIn("member@example.com", "member-changed-password")).status).toBe(200);
	});

	it("doesn't offer password resets over HTTP", async () => {
		const response = await ctx.auth.handler(
			new Request("http://localhost:3000/api/auth/request-password-reset", {
				method: "POST",
				headers: { "content-type": "application/json", origin: "http://localhost:3000" },
				body: JSON.stringify({ email: "member@example.com" }),
			}),
		);
		expect(response.status).toBe(404);
	});

	it("refuses a link for an account that doesn't exist", async () => {
		const { createResetLink } = await import("#/server/passwords");
		await expect(createResetLink(ctx, "no-such-user")).rejects.toThrow(/doesn't exist/);
	});
});

describe("changing a password", () => {
	it("needs the current password and signs other devices out", async () => {
		const other = cookieOf(await signIn("admin@example.com", "a-long-password"));
		const here = cookieOf(await signIn("admin@example.com", "a-long-password"));
		await expect(
			ctx.auth.api.changePassword({
				body: { currentPassword: "not-my-password", newPassword: "admin-new-password" },
				headers: new Headers({ cookie: here }),
			}),
		).rejects.toThrow();
		await ctx.auth.api.changePassword({
			body: { currentPassword: "a-long-password", newPassword: "admin-new-password", revokeOtherSessions: true },
			headers: new Headers({ cookie: here }),
		});
		expect((await signIn("admin@example.com", "admin-new-password")).status).toBe(200);
		expect(await ctx.auth.api.getSession({ headers: new Headers({ cookie: other }) })).toBeNull();
	});
});

describe("exporting an account", () => {
	it("includes everything the account owns and nothing of anyone else's", async () => {
		const mine = await createApplication(ctx.db, member, {
			company: "Acme",
			title: "Engineer",
			status: "saved",
			date: "2026-12-01",
			notes: "Referred by Sam",
		});
		await updateApplication(ctx.db, member, mine.id, { status: "applied" }, "2026-12-03");
		await createApplication(ctx.db, admin, { company: "Admin's secret", title: "Role", status: "saved" });
		await saveResume(ctx.db, member, { name: "Base", content: "# Member\n\nSkills" });
		await saveProfile(ctx.db, member, { firstName: "Mem", answers: [] });
		await uploadDocument(
			ctx.db,
			ctx.storage,
			member,
			{ applicationId: mine.id, filename: "cv.pdf", contentType: "application/pdf" },
			new TextEncoder().encode("%PDF-1.4 member"),
			1024 * 1024,
		);

		const data = await readExport(member);
		expect(data.format).toBe("jobtrail-export");
		expect(data.applications.map((a) => a.company)).toEqual(["Acme"]);
		expect(data.applications[0]?.stageDates).toEqual({ saved: "2026-12-01", applied: "2026-12-03" });
		expect(data.applications[0]?.notes).toBe("Referred by Sam");
		expect(data.resumes.map((r) => r.content)).toEqual(["# Member\n\nSkills"]);
		expect(data.profile.firstName).toBe("Mem");
		expect(data.documents).toHaveLength(1);
		expect(data.documents[0]?.size).toBe(15);
		expect(data.documents[0]).not.toHaveProperty("storageKey");
		expect(Buffer.from(data.documents[0]?.base64 ?? "", "base64").toString()).toBe("%PDF-1.4 member");
		expect(JSON.stringify(data)).not.toContain("Admin's secret");
	});

	it("serves the same export over the API with a key", async () => {
		const { handleRest } = await import("#/server/rest");
		const { key } = await ctx.auth.api.createApiKey({ body: { name: "Backup script", userId: member } });
		const response = await handleRest(
			new Request("http://localhost:3000/api/v1/export", { headers: { authorization: `Bearer ${key}` } }),
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		const body = (await response.json()) as { applications: { company: string }[] };
		expect(body.applications.map((a) => a.company)).toEqual(["Acme"]);
	});

	it("fails rather than leaving out a file storage can't read", async () => {
		const failing = {
			...ctx.storage,
			get: async () => {
				throw new Error("storage is down");
			},
		};
		const { exportStream } = await import("#/server/export");
		const stream = await exportStream(ctx.db, failing, member);
		await expect(new Response(stream).text()).rejects.toThrow(/storage is down/);
	});

	it("writes valid JSON for an account with no files", async () => {
		const data = await readExport(admin);
		expect(data.documents).toEqual([]);
		expect(data.applications.map((a) => a.company)).toEqual(["Admin's secret"]);
	});
});
