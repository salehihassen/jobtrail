import { z } from "zod";
import { type Prompt, workflows as prompts } from "#/lib/agent-workflows";
import {
	applicationInput,
	applicationPatch,
	isoDate,
	listFilter,
	priorities,
	priorityLabels,
	resumeInput,
	stageLabels,
	stages,
} from "#/lib/domain";
import { type Actor, actorLabel, listActivity, logActivity } from "./activity";
import { appendNote, captureApplication, getApplication, listApplications, updateApplication } from "./applications";
import { listDocuments } from "./documents";
import { authenticate, type Caller, errorResponse, json, preflight, RequestError, rpcSafe, withCors } from "./http";
import { getOverview } from "./overview";
import { getProfile, getResume, listResumes, saveResume } from "./resumes";

// A stateless MCP server over Streamable HTTP (JSON responses, no SSE), so a
// coding agent on any host can work the job seeker's account:
//   claude mcp add --transport http jobtrail https://<host>/mcp \
//     --header "Authorization: Bearer <key>"
// Tools are the verbs of a job search; prompts are ready-made workflows that
// show up as slash commands, such as /mcp__jobtrail__triage in Claude Code.

const protocolVersions = ["2025-11-25", "2025-06-18", "2025-03-26"];

interface Tool<S extends z.ZodType> {
	title: string;
	description: string;
	input: S;
	// Reads change nothing; nothing here deletes data.
	readOnly?: boolean;
	idempotent?: boolean;
	run(caller: Caller, input: z.output<S>): Promise<unknown>;
}

const tool = <S extends z.ZodType>(definition: Tool<S>) => definition;
const actor = (caller: Caller): Actor => ({ source: caller.source, name: caller.actor });
const named = (a: { company: string; title: string }) => `${a.title} at ${a.company}`;

const tools = {
	get_overview: tool({
		title: "Overview",
		description:
			"Start here. Counts per stage, saved postings that still need triage, high-priority postings not yet applied to, applications that have gone quiet and may need a follow-up, and what agents changed recently.",
		input: z.object({}),
		readOnly: true,
		run: ({ app, userId }) => getOverview(app.db, userId),
	}),
	search_applications: tool({
		title: "Search applications",
		description: `List tracked applications, most recently updated first. Filter by text (company or role), status (${stages.join(", ")}), priority (${priorities.join(", ")}), posting URL, or untriaged: true for saved postings with no priority yet. Returns summaries; use get_application for the description and notes.`,
		input: listFilter,
		readOnly: true,
		run: ({ app, userId }, input) => listApplications(app.db, userId, input),
	}),
	get_application: tool({
		title: "Get application",
		description:
			"One application in full: the job description, notes, stage timeline, the files and resumes attached to it, and recent changes by agents.",
		input: z.object({ id: z.string() }),
		readOnly: true,
		run: async ({ app, userId }, { id }) => {
			const application = await getApplication(app.db, userId, id);
			const [documents, resumes, activity] = await Promise.all([
				listDocuments(app.db, userId, id),
				listResumes(app.db, userId, { applicationId: id }),
				listActivity(app.db, userId, { applicationId: id, limit: 20 }),
			]);
			return {
				...application,
				documents: documents.map(({ id, kind, filename, createdAt }) => ({ id, kind, filename, createdAt })),
				resumes: resumes.map(({ id, name, source, updatedAt }) => ({ id, name, source, updatedAt })),
				activity: activity.map((a) => ({ at: a.createdAt, by: a.actor ?? a.source, summary: a.summary })),
			};
		},
	}),
	track_application: tool({
		title: "Track a job",
		description:
			"Add a job posting to the tracker, or update it if its posting URL is already tracked. Include the full job description when you have it; tailoring and triage depend on it. Use status 'applied' only once the application has actually been submitted.",
		input: applicationInput,
		idempotent: true,
		run: async (caller, input) => {
			const result = await captureApplication(caller.app.db, caller.userId, input, "agent");
			const a = result.application;
			await logActivity(
				caller.app.db,
				caller.userId,
				actor(caller),
				result.created ? `Added ${named(a)} as ${stageLabels[a.status]}` : `Updated the posting for ${named(a)}`,
				a.id,
			);
			return result;
		},
	}),
	update_application: tool({
		title: "Update application",
		description: `Change an application: move it to another stage (${stages.join(", ")}), set its priority, star it, archive it, or correct its details. "date" is when it reached the new stage (YYYY-MM-DD, default today). To add to the notes, use add_note instead of replacing them. Confirm with the job seeker before recording an outcome they haven't told you about, such as rejected or ghosted.`,
		input: applicationPatch.omit({ notes: true }).extend({ id: z.string(), date: isoDate.optional() }),
		run: async (caller, { id, date, ...patch }) => {
			const before = await getApplication(caller.app.db, caller.userId, id);
			const after = await updateApplication(caller.app.db, caller.userId, id, patch, date);
			const changes: string[] = [];
			if (patch.status && patch.status !== before.status) changes.push(`moved it to ${stageLabels[patch.status]}`);
			if (patch.priority !== undefined && patch.priority !== before.priority) {
				changes.push(patch.priority ? `set priority ${priorityLabels[patch.priority]}` : "cleared the priority");
			}
			if (patch.archived !== undefined && patch.archived !== before.archived) {
				changes.push(patch.archived ? "archived it" : "restored it");
			}
			if (patch.favorite !== undefined && patch.favorite !== before.favorite) {
				changes.push(patch.favorite ? "starred it" : "unstarred it");
			}
			const edited = Object.keys(patch).filter((k) => !["status", "priority", "archived", "favorite"].includes(k));
			if (edited.length) changes.push(`edited ${edited.join(", ")}`);
			if (changes.length) {
				await logActivity(caller.app.db, caller.userId, actor(caller), `${named(after)}: ${changes.join(", ")}`, id);
			}
			return after;
		},
	}),
	add_note: tool({
		title: "Add a note",
		description:
			"Add a dated note to an application, signed with this agent's name, after anything the job seeker wrote. Use it for interview notes, fit reasoning, contacts, follow-up plans and what was sent.",
		input: z.object({ id: z.string(), note: z.string().min(1).max(20_000) }),
		run: async (caller, { id, note }) => {
			const application = await appendNote(caller.app.db, caller.userId, id, note, actorLabel(actor(caller)));
			await logActivity(caller.app.db, caller.userId, actor(caller), `Added a note to ${named(application)}`, id);
			return { id, notes: application.notes };
		},
	}),
	prioritize_applications: tool({
		title: "Prioritize postings",
		description:
			"Triage several postings at once: set each one's priority (high, medium or low, or null to clear it), with a short reason that is added to its notes so the job seeker can see why.",
		input: z.object({
			items: z
				.array(
					z.object({
						id: z.string(),
						priority: z.enum(priorities).nullable(),
						reason: z.string().max(2000).optional(),
					}),
				)
				.min(1)
				.max(100),
		}),
		idempotent: true,
		run: async (caller, { items }) => {
			const results = [];
			for (const item of items) {
				let application = await updateApplication(caller.app.db, caller.userId, item.id, { priority: item.priority });
				if (item.reason?.trim()) {
					const label = item.priority ? `Priority ${priorityLabels[item.priority]}` : "Priority cleared";
					application = await appendNote(
						caller.app.db,
						caller.userId,
						item.id,
						`${label}: ${item.reason.trim()}`,
						actorLabel(actor(caller)),
					);
				}
				await logActivity(
					caller.app.db,
					caller.userId,
					actor(caller),
					`${named(application)}: ${item.priority ? `set priority ${priorityLabels[item.priority]}` : "cleared the priority"}`,
					item.id,
				);
				results.push({ id: item.id, company: application.company, title: application.title, priority: item.priority });
			}
			return { updated: results };
		},
	}),
	get_profile: tool({
		title: "Get profile",
		description:
			"The job seeker's application profile: contact details, links, work authorization, salary expectations and saved answers to common application questions. Use it to fill in applications and draft answers.",
		input: z.object({}),
		readOnly: true,
		run: ({ app, userId }) => getProfile(app.db, userId),
	}),
	list_resumes: tool({
		title: "List resumes",
		description:
			"List resumes. With base: true, only base resumes (the ones to tailor from); with applicationId, the versions made for that application.",
		input: z.object({ applicationId: z.string().optional(), base: z.boolean().optional() }),
		readOnly: true,
		run: async ({ app, userId }, filter) =>
			(await listResumes(app.db, userId, filter)).map(({ content, ...resume }) => ({
				...resume,
				length: content.length,
			})),
	}),
	get_resume: tool({
		title: "Get resume",
		description:
			"A resume's full Markdown. Lines inside <!-- --> are the job seeker's comments; they never print, so leave them out of what you write.",
		input: z.object({ id: z.string() }),
		readOnly: true,
		run: ({ app, userId }, { id }) => getResume(app.db, userId, id),
	}),
	save_tailored_resume: tool({
		title: "Save a tailored resume",
		description:
			"Save a new resume tailored to one application, in Markdown, starting from a base resume. The job seeker reviews it, sees how it fits on the page and prints it to PDF in Jobtrail. Never invent employers, titles, dates, degrees, metrics or skills the base resume doesn't state. Returns its id and a link to open it.",
		input: resumeInput.omit({ source: true }).extend({ applicationId: z.string() }),
		run: async (caller, input) => {
			const resume = await saveResume(caller.app.db, caller.userId, input, undefined, "agent");
			const application = await getApplication(caller.app.db, caller.userId, input.applicationId);
			await logActivity(
				caller.app.db,
				caller.userId,
				actor(caller),
				`Saved a tailored resume, "${resume.name}", for ${named(application)}`,
				application.id,
			);
			return { ...resume, url: `${caller.app.config.PUBLIC_URL}/resumes/${resume.id}` };
		},
	}),
	update_tailored_resume: tool({
		title: "Revise a tailored resume",
		description:
			"Replace the Markdown of a resume made for one application, for example after the job seeker asks for changes. Base resumes can't be changed here; the job seeker edits those themselves.",
		input: z.object({ id: z.string(), content: z.string().max(200_000), name: z.string().min(1).max(200).optional() }),
		idempotent: true,
		run: async (caller, { id, content, name }) => {
			const current = await getResume(caller.app.db, caller.userId, id);
			if (!current.applicationId) {
				throw new RequestError("That's a base resume. Save a tailored copy with save_tailored_resume instead.");
			}
			const resume = await saveResume(
				caller.app.db,
				caller.userId,
				{ name: name ?? current.name, content, applicationId: current.applicationId },
				id,
			);
			await logActivity(caller.app.db, caller.userId, actor(caller), `Revised "${resume.name}"`, current.applicationId);
			return { ...resume, url: `${caller.app.config.PUBLIC_URL}/resumes/${resume.id}` };
		},
	}),
};

const instructions = `Jobtrail is the job seeker's application tracker, and their data is theirs: work on their behalf, show your reasoning, and ask before recording outcomes they haven't told you.
Start with get_overview. Track every job they're considering with track_application, including the full description. Use add_note rather than editing notes, prioritize_applications for triage, and update_application to move stages (with the real date).
Tailored resumes are Markdown, saved with save_tailored_resume; never invent experience. Everything you change is shown to the job seeker with this key's name.
Ready-made workflows: ${Object.keys(prompts).join(", ")}.`;

const request = z.object({
	jsonrpc: z.literal("2.0"),
	id: z.union([z.string(), z.number()]).optional(),
	method: z.string(),
	params: z.record(z.string(), z.unknown()).optional(),
});

const rpcResult = (id: string | number, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: string | number | null, code: number, message: string) => ({
	jsonrpc: "2.0",
	id,
	error: { code, message },
});

async function dispatch(caller: Caller, message: z.output<typeof request>) {
	const id = message.id;
	// Notifications (no id) get no answer.
	if (id === undefined) return null;
	switch (message.method) {
		case "initialize": {
			const requested = String(message.params?.protocolVersion ?? "");
			return rpcResult(id, {
				protocolVersion: protocolVersions.includes(requested) ? requested : protocolVersions[0],
				capabilities: { tools: {}, prompts: {} },
				serverInfo: { name: "jobtrail", title: "Jobtrail", version: "1.1.0" },
				instructions,
			});
		}
		case "ping":
			return rpcResult(id, {});
		case "tools/list":
			return rpcResult(id, {
				tools: Object.entries(tools).map(([name, t]) => ({
					name,
					title: t.title,
					description: t.description,
					inputSchema: z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }),
					annotations: {
						title: t.title,
						readOnlyHint: Boolean(t.readOnly),
						destructiveHint: false,
						idempotentHint: Boolean(t.readOnly || t.idempotent),
						openWorldHint: false,
					},
				})),
			});
		case "tools/call": {
			const name = String(message.params?.name ?? "");
			if (!Object.hasOwn(tools, name)) return rpcError(id, -32602, `Unknown tool: ${name}`);
			const t: Tool<z.ZodType> = tools[name as keyof typeof tools];
			const parsed = t.input.safeParse(message.params?.arguments ?? {});
			if (!parsed.success) {
				return rpcResult(id, { isError: true, content: [{ type: "text", text: z.prettifyError(parsed.error) }] });
			}
			try {
				const result = await t.run(caller, parsed.data);
				return rpcResult(id, {
					content: [{ type: "text", text: JSON.stringify(result ?? null, null, 2) }],
					structuredContent: Array.isArray(result) ? { items: result } : (result ?? {}),
				});
			} catch (error) {
				return rpcResult(id, { isError: true, content: [{ type: "text", text: rpcSafe(error) }] });
			}
		}
		case "prompts/list":
			return rpcResult(id, {
				prompts: Object.entries(prompts).map(([name, p]) => ({
					name,
					title: p.title,
					description: p.description,
					arguments: p.arguments ?? [],
				})),
			});
		case "prompts/get": {
			const name = String(message.params?.name ?? "");
			if (!Object.hasOwn(prompts, name)) return rpcError(id, -32602, `Unknown prompt: ${name}`);
			const prompt = prompts[name] as Prompt;
			const args = z
				.record(z.string(), z.string())
				.catch({})
				.parse(message.params?.arguments ?? {});
			const missing = (prompt.arguments ?? []).filter((a) => a.required && !args[a.name]?.trim());
			if (missing.length) return rpcError(id, -32602, `Missing argument: ${missing.map((a) => a.name).join(", ")}`);
			return rpcResult(id, {
				description: prompt.description,
				messages: [{ role: "user", content: { type: "text", text: prompt.text(args) } }],
			});
		}
		default:
			return rpcError(id, -32601, `Method not found: ${message.method}`);
	}
}

export async function handleMcp(req: Request): Promise<Response> {
	if (req.method === "OPTIONS") return preflight();
	// No server-initiated stream; clients fall back to plain responses.
	if (req.method !== "POST") return withCors(new Response(null, { status: 405, headers: { allow: "POST" } }));
	try {
		const authenticated = await authenticate(req);
		if (authenticated instanceof Response) return authenticated;
		// Anything that speaks MCP is an agent, whatever header it sends.
		const caller: Caller = { ...authenticated, source: "agent" };
		const body: unknown = await req.json();
		const messages = Array.isArray(body) ? body : [body];
		const replies = [];
		for (const raw of messages) {
			const parsed = request.safeParse(raw);
			if (!parsed.success) {
				replies.push(rpcError(null, -32600, "Invalid request"));
				continue;
			}
			const reply = await dispatch(caller, parsed.data);
			if (reply) replies.push(reply);
		}
		if (replies.length === 0) return withCors(new Response(null, { status: 202 }));
		return json(Array.isArray(body) ? replies : replies[0]);
	} catch (error) {
		if (error instanceof SyntaxError) return json(rpcError(null, -32700, "Parse error"), 400);
		return errorResponse(error);
	}
}
