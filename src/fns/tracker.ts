import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { stripComments } from "#/lib/comments";
import {
	applicationInput,
	applicationPatch,
	documentKinds,
	listFilter,
	profileSchema,
	resumeInput,
	stageDateInput,
} from "#/lib/domain";
import { listActivity } from "#/server/activity";
import { AiError, tailorResume } from "#/server/ai";
import {
	createApplication,
	deleteApplication,
	getApplication,
	listApplications,
	setStageDate as setStageDateFor,
	stageCounts,
	updateApplication,
} from "#/server/applications";
import { deleteDocument, listDocuments, uploadDocument } from "#/server/documents";
import { deleteResume, getProfile, getResume, listResumes, saveProfile, saveResume } from "#/server/resumes";
import { signedIn } from "./session";

// Each call is written out in full: the Start compiler only recognizes
// createServerFn(...) chains, and strips their handlers from the client.
const id = z.object({ id: z.string() });

export const getBoard = createServerFn({ method: "GET" })
	.middleware([signedIn])
	.validator(listFilter)
	.handler(async ({ data, context: { app, userId } }) => ({
		applications: await listApplications(app.db, userId, data),
		counts: await stageCounts(app.db, userId),
	}));

export const getApplicationDetail = createServerFn({ method: "GET" })
	.middleware([signedIn])
	.validator(id)
	.handler(async ({ data, context: { app, userId } }) => ({
		application: await getApplication(app.db, userId, data.id),
		documents: await listDocuments(app.db, userId, data.id),
		resumes: await listResumes(app.db, userId, { applicationId: data.id }),
		baseResumes: (await listResumes(app.db, userId, { base: true })).map(({ id, name, updatedAt }) => ({
			id,
			name,
			updatedAt,
		})),
		activity: await listActivity(app.db, userId, { applicationId: data.id, limit: 30 }),
	}));

// What agents, scripts and the extension changed recently, across everything.
export const getActivity = createServerFn({ method: "GET" })
	.middleware([signedIn])
	.handler(({ context: { app, userId } }) => listActivity(app.db, userId, { limit: 30 }));

export const addApplication = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(applicationInput)
	.handler(({ data, context: { app, userId } }) => createApplication(app.db, userId, data));

export const editApplication = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(id.extend({ patch: applicationPatch, date: z.iso.date().optional() }))
	.handler(({ data, context: { app, userId } }) => updateApplication(app.db, userId, data.id, data.patch, data.date));

export const setStageDate = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(id.extend(stageDateInput.shape))
	.handler(({ data: { id, ...stage }, context: { app, userId } }) => setStageDateFor(app.db, userId, id, stage));

export const removeApplication = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(id)
	.handler(async ({ data, context: { app, userId } }) => {
		const keys = await deleteApplication(app.db, userId, data.id);
		await Promise.allSettled(keys.map((key) => app.storage.delete(key)));
	});

export const removeDocument = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(id)
	.handler(({ data, context: { app, userId } }) => deleteDocument(app.db, app.storage, userId, data.id));

export const getResumes = createServerFn({ method: "GET" })
	.middleware([signedIn])
	.handler(async ({ context: { app, userId } }) => {
		const [resumes, applications] = await Promise.all([listResumes(app.db, userId), listApplications(app.db, userId)]);
		const [archivedApplications, documents] = await Promise.all([
			listApplications(app.db, userId, { archived: true }),
			listDocuments(app.db, userId),
		]);
		const names = new Map([...applications, ...archivedApplications].map((a) => [a.id, `${a.title} at ${a.company}`]));
		return {
			resumes: resumes.map(({ content, ...resume }) => ({
				...resume,
				applicationName: resume.applicationId ? (names.get(resume.applicationId) ?? "Deleted application") : null,
				preview: stripComments(content).slice(0, 240),
			})),
			// Files that aren't attached to one application: base copies people upload.
			files: documents.filter((d) => !d.applicationId),
		};
	});

export const getResumeDetail = createServerFn({ method: "GET" })
	.middleware([signedIn])
	.validator(id)
	.handler(({ data, context: { app, userId } }) => getResume(app.db, userId, data.id));

export const writeResume = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(resumeInput.extend({ id: z.string().optional() }))
	.handler(({ data: { id, ...input }, context: { app, userId } }) => saveResume(app.db, userId, input, id));

export const removeResume = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(id)
	.handler(({ data, context: { app, userId } }) => deleteResume(app.db, userId, data.id));

export const tailorForApplication = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(z.object({ applicationId: z.string(), resumeId: z.string() }))
	.handler(async ({ data, context: { app, userId } }) => {
		const [application, base] = await Promise.all([
			getApplication(app.db, userId, data.applicationId),
			getResume(app.db, userId, data.resumeId),
		]);
		try {
			const content = await tailorResume(app.config, { ...application, resume: stripComments(base.content) });
			const resume = await saveResume(
				app.db,
				userId,
				{ name: `${base.name}, for ${application.company}`, content, applicationId: application.id },
				undefined,
				"ai",
			);
			return { ok: true as const, resume };
		} catch (error) {
			if (error instanceof AiError) return { ok: false as const, message: error.message };
			throw error;
		}
	});

export const getMyProfile = createServerFn({ method: "GET" })
	.middleware([signedIn])
	.handler(({ context: { app, userId } }) => getProfile(app.db, userId));

export const writeProfile = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(profileSchema)
	.handler(({ data, context: { app, userId } }) => saveProfile(app.db, userId, data));

export const getApiKeys = createServerFn({ method: "GET" })
	.middleware([signedIn])
	.handler(async ({ context: { app } }) => {
		const result = await app.auth.api.listApiKeys({ headers: getRequestHeaders() });
		const keys = Array.isArray(result) ? result : result.apiKeys;
		return keys.map((key) => ({
			id: key.id,
			name: key.name,
			start: key.start,
			createdAt: new Date(key.createdAt).toISOString(),
			lastRequest: key.lastRequest ? new Date(key.lastRequest).toISOString() : null,
		}));
	});

export const createApiKey = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(z.object({ name: z.string().trim().min(1).max(64) }))
	.handler(async ({ data, context: { app } }) => {
		const key = await app.auth.api.createApiKey({ body: { name: data.name }, headers: getRequestHeaders() });
		return { key: key.key };
	});

export const revokeApiKey = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(id)
	.handler(async ({ data, context: { app } }) => {
		await app.auth.api.deleteApiKey({ body: { keyId: data.id }, headers: getRequestHeaders() });
	});

export const uploadFile = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator((input: unknown) => {
		if (!(input instanceof FormData)) throw new Error("Expected form data");
		const file = input.get("file");
		if (!(file instanceof File)) throw new Error("Choose a file to upload");
		return {
			file,
			applicationId: z.string().nullish().parse(input.get("applicationId")) || null,
			kind: z.enum(documentKinds).parse(input.get("kind") ?? "resume"),
		};
	})
	.handler(async ({ data, context: { app, userId } }) =>
		uploadDocument(
			app.db,
			app.storage,
			userId,
			{ applicationId: data.applicationId, kind: data.kind, filename: data.file.name, contentType: data.file.type },
			new Uint8Array(await data.file.arrayBuffer()),
			app.config.MAX_UPLOAD_MB * 1024 * 1024,
		),
	);
