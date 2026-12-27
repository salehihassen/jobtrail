import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApplication, getApplication, listApplications } from "#/server/applications";
import type { AppContext } from "#/server/context";
import { uploadDocument } from "#/server/documents";
import { createInvite, describeInvite, listMembers, removeAccount, roleOf, setRole } from "#/server/members";
import { saveResume } from "#/server/resumes";

// Sign-up is closed here, as it is by default: after the first account,
// people join only with an invite.
const dir = mkdtempSync(join(tmpdir(), "jobtrail-people-"));
Object.assign(process.env, {
	NODE_ENV: "test",
	DATABASE_URL: `sqlite:${join(dir, "test.db")}`,
	STORAGE_DIR: join(dir, "files"),
	PUBLIC_URL: "http://localhost:3000",
	ALLOW_SIGNUP: "false",
});

let ctx: AppContext;
let admin: string;

const signUp = (email: string, invite?: string) =>
	ctx.auth.api.signUpEmail({
		body: { email, password: "a-long-password", name: email.split("@")[0] ?? email },
		headers: invite ? new Headers({ "x-jobtrail-invite": invite }) : new Headers(),
	});

beforeAll(async () => {
	const { app } = await import("#/server/context");
	ctx = await app();
	admin = (await signUp("owner@example.com")).user.id;
});

afterAll(async () => {
	await ctx?.database.close();
	rmSync(dir, { recursive: true, force: true });
});

describe("people", () => {
	it("makes the first account the admin and closes sign-up after it", async () => {
		expect(await roleOf(ctx.db, admin)).toBe("admin");
		await expect(signUp("stranger@example.com")).rejects.toThrow(/invitation/);
	});

	it("lets someone join once with an invite, as the role it grants", async () => {
		const invite = await createInvite(ctx.db, admin, { role: "member" });
		expect(await describeInvite(ctx.db, invite.token)).toEqual({ email: null, invitedBy: "owner" });
		const joined = await signUp("friend@example.com", invite.token);
		expect(await roleOf(ctx.db, joined.user.id)).toBe("member");
		// Used up.
		expect(await describeInvite(ctx.db, invite.token)).toBeNull();
		await expect(signUp("another@example.com", invite.token)).rejects.toThrow(/expired or was already used/);
	});

	it("holds an invite for one address when it names one", async () => {
		const invite = await createInvite(ctx.db, admin, { email: "Named@Example.com", role: "admin" });
		await expect(signUp("someone-else@example.com", invite.token)).rejects.toThrow(/named@example.com/);
		const joined = await signUp("named@example.com", invite.token);
		expect(await roleOf(ctx.db, joined.user.id)).toBe("admin");
	});

	it("never leaves the instance without an admin", async () => {
		const members = await listMembers(ctx.db);
		const named = members.find((m) => m.email === "named@example.com");
		await setRole(ctx.db, named?.id ?? "", "member");
		await expect(setRole(ctx.db, admin, "member")).rejects.toThrow(/always needs one/);
	});

	it("keeps every account's tracker private", async () => {
		const friend = (await listMembers(ctx.db)).find((m) => m.email === "friend@example.com")?.id ?? "";
		const mine = await createApplication(ctx.db, admin, { company: "Mine", title: "Role" });
		expect(await listApplications(ctx.db, friend)).toEqual([]);
		await expect(getApplication(ctx.db, friend, mine.id)).rejects.toThrow(/not found/);
		await expect(saveResume(ctx.db, friend, { name: "Sneaky", content: "x", applicationId: mine.id })).rejects.toThrow(
			/not found/,
		);
	});

	it("deletes an account with all of its data and files, and nobody else's", async () => {
		const invite = await createInvite(ctx.db, admin, {});
		const leaving = (await signUp("leaving@example.com", invite.token)).user.id;
		const application = await createApplication(ctx.db, leaving, { company: "Gone", title: "Role" });
		await saveResume(ctx.db, leaving, { name: "Base", content: "# Me" });
		const file = await uploadDocument(
			ctx.db,
			ctx.storage,
			leaving,
			{ applicationId: application.id, filename: "cv.pdf", contentType: "application/pdf" },
			new TextEncoder().encode("%PDF-1.4"),
			1024 * 1024,
		);
		const path = join(dir, "files", `${leaving}/${file.id}.pdf`);
		expect(existsSync(path)).toBe(true);
		const adminApps = (await listApplications(ctx.db, admin)).length;

		await removeAccount(ctx.db, ctx.storage, leaving);

		expect(existsSync(path)).toBe(false);
		expect((await listMembers(ctx.db)).some((m) => m.id === leaving)).toBe(false);
		expect(await ctx.db.selectFrom("application").select("id").where("user_id", "=", leaving).execute()).toEqual([]);
		expect(await ctx.db.selectFrom("resume").select("id").where("user_id", "=", leaving).execute()).toEqual([]);
		expect((await listApplications(ctx.db, admin)).length).toBe(adminApps);
		await expect(removeAccount(ctx.db, ctx.storage, admin)).rejects.toThrow(/only admin/);
	});
});

describe("agents over MCP", () => {
	let key: string;
	let otherKey: string;
	let rpcId = 0;

	const call = async (method: string, params: Record<string, unknown> = {}, bearer = key) => {
		const { handleMcp } = await import("#/server/mcp");
		const response = await handleMcp(
			new Request("http://localhost:3000/mcp", {
				method: "POST",
				headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
				body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
			}),
		);
		return (await response.json()) as { result?: Record<string, unknown> & { isError?: boolean }; error?: unknown };
	};
	const tool = async (name: string, args: Record<string, unknown>, bearer = key) => {
		const { result } = await call("tools/call", { name, arguments: args }, bearer);
		const text = ((result?.content ?? []) as { text: string }[])[0]?.text ?? "";
		return { isError: Boolean(result?.isError), text, data: result?.isError ? null : JSON.parse(text) };
	};

	beforeAll(async () => {
		key = (await ctx.auth.api.createApiKey({ body: { name: "Claude Code on laptop", userId: admin } })).key;
		const friend = (await listMembers(ctx.db)).find((m) => m.email === "friend@example.com")?.id ?? "";
		otherKey = (await ctx.auth.api.createApiKey({ body: { name: "Friend's agent", userId: friend } })).key;
	});

	it("offers job-search tools, marked read-only where they are, and workflows as prompts", async () => {
		const { result } = await call("tools/list");
		const tools = result?.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
		const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
		expect(Object.keys(byName)).toEqual(
			expect.arrayContaining(["get_overview", "add_note", "prioritize_applications", "update_tailored_resume"]),
		);
		expect(byName.get_overview?.annotations.readOnlyHint).toBe(true);
		expect(byName.add_note?.annotations.readOnlyHint).toBe(false);

		const prompts = (await call("prompts/list")).result?.prompts as { name: string }[];
		expect(prompts.map((p) => p.name)).toEqual(
			expect.arrayContaining(["triage", "tailor_resume", "prepare_application", "review_pipeline", "debrief"]),
		);
		const tailor = await call("prompts/get", { name: "tailor_resume", arguments: { application: "Acme" } });
		expect(JSON.stringify(tailor.result)).toContain("save_tailored_resume");
		expect((await call("prompts/get", { name: "tailor_resume" })).error).toBeTruthy();
	});

	it("triages, takes notes and records everything under the key's name", async () => {
		const tracked = await tool("track_application", {
			company: "Acme",
			title: "Platform Engineer",
			url: "https://jobs.example.com/acme/1",
			description: "Kubernetes and TypeScript",
		});
		const id = tracked.data.application.id as string;
		expect((await tool("get_overview", {})).data.untriaged.count).toBeGreaterThan(0);

		const triaged = await tool("prioritize_applications", {
			items: [{ id, priority: "high", reason: "Matches the k3s work" }],
		});
		expect(triaged.data.updated[0].priority).toBe("high");

		await tool("add_note", { id, note: "Recruiter: Sam. Follow up Friday." });
		const detail = (await tool("get_application", { id })).data;
		expect(detail.priority).toBe("high");
		expect(detail.notes).toMatch(/Claude Code on laptop\nPriority High: Matches the k3s work/);
		expect(detail.notes).toMatch(/Claude Code on laptop\nRecruiter: Sam\. Follow up Friday\.$/);
		expect(detail.activity.map((a: { by: string }) => a.by)).toEqual(Array(3).fill("Claude Code on laptop"));
		expect(detail.source).toBe("agent");

		const moved = await tool("update_application", { id, status: "applied", date: "2026-12-20" });
		expect(moved.data.stageDates.applied).toBe("2026-12-20");
		expect((await tool("get_application", { id })).data.activity[0].summary).toMatch(/moved it to Applied/);
	});

	it("revises only tailored resumes, never base ones", async () => {
		const [application] = await listApplications(ctx.db, admin, { q: "Acme" });
		const base = await saveResume(ctx.db, admin, { name: "Base", content: "# Me" });
		const refused = await tool("update_tailored_resume", { id: base.id, content: "# Changed" });
		expect(refused.isError).toBe(true);
		expect(refused.text).toMatch(/base resume/);

		const saved = await tool("save_tailored_resume", {
			name: "Me, for Acme",
			content: "# Me",
			applicationId: application?.id,
		});
		expect(saved.data.url).toBe(`http://localhost:3000/resumes/${saved.data.id}`);
		const revised = await tool("update_tailored_resume", { id: saved.data.id, content: "# Me, revised" });
		expect(revised.data.content).toBe("# Me, revised");
	});

	it("can't reach another person's data with their own key", async () => {
		const [application] = await listApplications(ctx.db, admin, { q: "Acme" });
		const peek = await tool("get_application", { id: application?.id }, otherKey);
		expect(peek.isError).toBe(true);
		expect((await tool("search_applications", {}, otherKey)).data).toEqual([]);
		const note = await tool("add_note", { id: application?.id, note: "hi" }, otherKey);
		expect(note.isError).toBe(true);
	});
});

describe("one account, many keys", () => {
	it("lets the extension and agents on several machines share one tracker, each revocable alone", async () => {
		const invite = await createInvite(ctx.db, admin, {});
		const seeker = (await signUp("many-keys@example.com", invite.token)).user.id;
		const make = async (name: string) => (await ctx.auth.api.createApiKey({ body: { name, userId: seeker } })).key;
		const extension = await make("Firefox on laptop");
		const laptopAgent = await make("Claude Code on laptop");
		const desktopAgent = await make("Claude Code on desktop");

		const { handleRest } = await import("#/server/rest");
		const { handleMcp } = await import("#/server/mcp");
		const rest = (key: string, path: string, init: RequestInit = {}) =>
			handleRest(
				new Request(`http://localhost:3000/api/v1/${path}`, {
					...init,
					headers: {
						authorization: `Bearer ${key}`,
						"content-type": "application/json",
						"x-jobtrail-client": "extension",
					},
				}),
			);
		const mcp = async (key: string, name: string, args: Record<string, unknown>) => {
			const response = await handleMcp(
				new Request("http://localhost:3000/mcp", {
					method: "POST",
					headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
					body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
				}),
			);
			const { result } = (await response.json()) as { result: { isError?: boolean; content: { text: string }[] } };
			return {
				isError: Boolean(result.isError),
				data: result.isError ? null : JSON.parse(result.content[0]?.text ?? "null"),
			};
		};

		// The extension records an application; both agents see the same one.
		const captured = await rest(extension, "applications/capture", {
			method: "POST",
			body: JSON.stringify({
				company: "Shared",
				title: "Engineer",
				url: "https://jobs.example.com/shared/1",
				status: "applied",
			}),
		});
		expect(captured.status).toBe(201);
		const id = ((await captured.json()) as { application: { id: string } }).application.id;
		expect(
			(await mcp(laptopAgent, "search_applications", { q: "Shared" })).data.map((a: { id: string }) => a.id),
		).toEqual([id]);
		expect((await mcp(desktopAgent, "get_application", { id })).data.id).toBe(id);

		// Each change is credited to the key that made it.
		await mcp(laptopAgent, "add_note", { id, note: "From the laptop" });
		await mcp(desktopAgent, "add_note", { id, note: "From the desktop" });
		const detail = (await mcp(desktopAgent, "get_application", { id })).data;
		expect(detail.notes).toContain("Claude Code on laptop\nFrom the laptop");
		expect(detail.notes).toContain("Claude Code on desktop\nFrom the desktop");
		expect(new Set(detail.activity.map((a: { by: string }) => a.by))).toEqual(
			new Set(["Firefox on laptop", "Claude Code on laptop", "Claude Code on desktop"]),
		);
		expect(detail.source).toBe("extension");

		// Revoking one key, the way the Agents page does, cuts off only that machine.
		const signIn = await ctx.auth.api.signInEmail({
			body: { email: "many-keys@example.com", password: "a-long-password" },
			asResponse: true,
		});
		const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
		const listed = await ctx.auth.api.listApiKeys({ headers: new Headers({ cookie }) });
		const keys = Array.isArray(listed) ? listed : listed.apiKeys;
		expect(keys.map((k) => k.name).sort()).toEqual([
			"Claude Code on desktop",
			"Claude Code on laptop",
			"Firefox on laptop",
		]);
		const laptopKey = keys.find((k) => k.name === "Claude Code on laptop");
		await ctx.auth.api.deleteApiKey({ body: { keyId: laptopKey?.id ?? "" }, headers: new Headers({ cookie }) });
		expect((await rest(laptopAgent, "me")).status).toBe(401);
		expect((await rest(extension, "me")).status).toBe(200);
		expect((await mcp(desktopAgent, "get_application", { id })).isError).toBe(false);
	});
});
