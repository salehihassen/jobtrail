import { z } from "zod";
import {
	applicationInput,
	applicationPatch,
	documentKinds,
	priorities,
	profileSchema,
	resumeInput,
	stageLabels,
	stages,
} from "#/lib/domain";
import { listActivity, logActivity } from "./activity";
import {
	appendNote,
	captureApplication,
	createApplication,
	deleteApplication,
	getApplication,
	listApplications,
	setStageDate,
	updateApplication,
} from "./applications";
import { deleteDocument, listDocuments, readDocument, uploadDocument } from "./documents";
import { exportStream } from "./export";
import {
	authenticate,
	type Caller,
	contentDisposition,
	errorResponse,
	json,
	preflight,
	problem,
	withCors,
} from "./http";
import { openApiDocument } from "./openapi";
import { getOverview } from "./overview";
import { deleteResume, getProfile, getResume, listResumes, saveProfile, saveResume } from "./resumes";

type Handler = (caller: Caller, params: string[], request: Request) => Promise<Response>;

const flag = z
	.enum(["true", "false"])
	.optional()
	.transform((value) => value === "true");

const body = async (request: Request) => request.json() as Promise<unknown>;

// Records what a key changed, under the key's name.
const log = (caller: Caller, summary: string, applicationId: string | null) =>
	logActivity(caller.app.db, caller.userId, { source: caller.source, name: caller.actor }, summary, applicationId);

// [method, path pattern, handler]; ":" segments are captured in order.
const routes: [string, string, Handler][] = [
	["GET", "me", async ({ userId, source, actor }) => json({ userId, source, key: actor })],
	[
		"GET",
		"export",
		async ({ app, userId }) =>
			withCors(
				new Response(await exportStream(app.db, app.storage, userId), {
					headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store" },
				}),
			),
	],
	["GET", "overview", async ({ app, userId }) => json(await getOverview(app.db, userId))],
	[
		"GET",
		"activity",
		async ({ app, userId }, _, request) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			const filter = z
				.object({ applicationId: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).optional() })
				.parse(query);
			return json({ activity: await listActivity(app.db, userId, filter) });
		},
	],

	[
		"GET",
		"applications",
		async ({ app, userId }, _, request) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			const filter = z
				.object({
					archived: flag,
					q: z.string().optional(),
					status: z.enum(stages).optional(),
					url: z.string().optional(),
					priority: z.enum(priorities).optional(),
					untriaged: flag,
				})
				.parse(query);
			return json({ applications: await listApplications(app.db, userId, filter) });
		},
	],
	[
		"POST",
		"applications",
		async (caller, _, request) => {
			const application = await createApplication(
				caller.app.db,
				caller.userId,
				applicationInput.parse(await body(request)),
				caller.source,
			);
			await log(caller, `Added ${application.title} at ${application.company}`, application.id);
			return json(application, 201);
		},
	],
	[
		"POST",
		"applications/capture",
		async (caller, _, request) => {
			const { application, created } = await captureApplication(
				caller.app.db,
				caller.userId,
				applicationInput.parse(await body(request)),
				caller.source,
			);
			const name = `${application.title} at ${application.company}`;
			await log(
				caller,
				created ? `Added ${name} as ${stageLabels[application.status]}` : `Updated the posting for ${name}`,
				application.id,
			);
			return json({ application, created }, created ? 201 : 200);
		},
	],
	["GET", "applications/:", async ({ app, userId }, [id]) => json(await getApplication(app.db, userId, id ?? ""))],
	[
		"PATCH",
		"applications/:",
		async (caller, [id], request) => {
			const patch = applicationPatch.parse(await body(request));
			const application = await updateApplication(caller.app.db, caller.userId, id ?? "", patch);
			const fields = Object.keys(patch);
			if (fields.length) {
				const what = patch.status ? `moved to ${stageLabels[patch.status]}` : `edited ${fields.join(", ")}`;
				await log(caller, `${application.title} at ${application.company}: ${what}`, application.id);
			}
			return json(application);
		},
	],
	[
		"POST",
		"applications/:/notes",
		async (caller, [id], request) => {
			const { note } = z.object({ note: z.string().min(1).max(20_000) }).parse(await body(request));
			const author = caller.actor ?? (caller.source === "extension" ? "Browser extension" : "API");
			const application = await appendNote(caller.app.db, caller.userId, id ?? "", note, author);
			await log(caller, `Added a note to ${application.title} at ${application.company}`, application.id);
			return json(application, 201);
		},
	],
	[
		"DELETE",
		"applications/:",
		async ({ app, userId }, [id]) => {
			const keys = await deleteApplication(app.db, userId, id ?? "");
			await Promise.allSettled(keys.map((key) => app.storage.delete(key)));
			return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*" } });
		},
	],
	[
		"PUT",
		"applications/:/stages/:",
		async ({ app, userId }, [id, stage], request) => {
			const { date } = z.object({ date: z.iso.date().nullable() }).parse(await body(request));
			return json(await setStageDate(app.db, userId, id ?? "", { stage, date }));
		},
	],
	[
		"GET",
		"applications/:/documents",
		async ({ app, userId }, [id]) => {
			await getApplication(app.db, userId, id ?? "");
			return json({ documents: await listDocuments(app.db, userId, id) });
		},
	],
	[
		"POST",
		"applications/:/documents",
		async ({ app, userId }, [id], request) => {
			const form = await request.formData();
			const file = form.get("file");
			if (!(file instanceof File)) return problem(400, 'Send the file as multipart form field "file".');
			const kind = z
				.enum(documentKinds)
				.default("resume")
				.parse(form.get("kind") ?? undefined);
			const document = await uploadDocument(
				app.db,
				app.storage,
				userId,
				{ applicationId: id, kind, filename: file.name || "document", contentType: file.type },
				new Uint8Array(await file.arrayBuffer()),
				app.config.MAX_UPLOAD_MB * 1024 * 1024,
			);
			return json(document, 201);
		},
	],
	[
		"GET",
		"documents/:",
		async ({ app, userId }, [id]) => {
			const { document, body } = await readDocument(app.db, app.storage, userId, id ?? "");
			return new Response(body, {
				headers: {
					"content-type": document.contentType,
					"content-disposition": contentDisposition(document.filename),
					"access-control-allow-origin": "*",
					"x-content-type-options": "nosniff",
				},
			});
		},
	],
	[
		"DELETE",
		"documents/:",
		async ({ app, userId }, [id]) => {
			await deleteDocument(app.db, app.storage, userId, id ?? "");
			return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*" } });
		},
	],

	[
		"GET",
		"resumes",
		async ({ app, userId }, _, request) => {
			const query = Object.fromEntries(new URL(request.url).searchParams);
			const filter = z.object({ applicationId: z.string().optional(), base: flag }).parse(query);
			return json({ resumes: await listResumes(app.db, userId, filter) });
		},
	],
	[
		"POST",
		"resumes",
		async ({ app, userId, source }, _, request) =>
			json(
				await saveResume(
					app.db,
					userId,
					resumeInput.parse(await body(request)),
					undefined,
					source === "agent" ? "agent" : undefined,
				),
				201,
			),
	],
	["GET", "resumes/:", async ({ app, userId }, [id]) => json(await getResume(app.db, userId, id ?? ""))],
	[
		"PUT",
		"resumes/:",
		async ({ app, userId }, [id], request) =>
			json(await saveResume(app.db, userId, resumeInput.parse(await body(request)), id)),
	],
	[
		"DELETE",
		"resumes/:",
		async ({ app, userId }, [id]) => {
			await deleteResume(app.db, userId, id ?? "");
			return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*" } });
		},
	],

	["GET", "profile", async ({ app, userId }) => json(await getProfile(app.db, userId))],
	[
		"PUT",
		"profile",
		async ({ app, userId }, _, request) =>
			json(await saveProfile(app.db, userId, profileSchema.parse(await body(request)))),
	],
];

function match(pattern: string, path: string[]): string[] | null {
	const parts = pattern.split("/");
	if (parts.length !== path.length) return null;
	const params: string[] = [];
	for (const [i, part] of parts.entries()) {
		const segment = path[i] ?? "";
		if (part === ":") params.push(decodeURIComponent(segment));
		else if (part !== segment) return null;
	}
	return params;
}

export async function handleRest(request: Request): Promise<Response> {
	if (request.method === "OPTIONS") return preflight();
	const path = new URL(request.url).pathname
		.replace(/^\/api\/v1\/?/, "")
		.replace(/\/$/, "")
		.split("/");
	if (path.join("/") === "openapi.json" && request.method === "GET") return json(openApiDocument());

	const matches = routes.flatMap(([method, pattern, handler]) => {
		const params = match(pattern, path);
		return params ? [{ method, params, handler }] : [];
	});
	if (matches.length === 0) return problem(404, "No such endpoint. See /api/v1/openapi.json.");
	const route = matches.find((m) => m.method === request.method);
	if (!route) return problem(405, `Use ${matches.map((m) => m.method).join(" or ")} here.`);

	try {
		const caller = await authenticate(request);
		if (caller instanceof Response) return caller;
		return await route.handler(caller, route.params, request);
	} catch (error) {
		return errorResponse(error);
	}
}
