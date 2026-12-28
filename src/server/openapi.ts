import { z } from "zod";
import { applicationInput, applicationPatch, priorities, profileSchema, resumeInput, stages } from "#/lib/domain";

// A small OpenAPI description of /api/v1, generated from the same schemas
// the endpoints validate with, for people building an extension or agent.
const schema = (s: z.ZodType) => z.toJSONSchema(s, { io: "input", unrepresentable: "any" });
const jsonBody = (s: z.ZodType) => ({ required: true, content: { "application/json": { schema: schema(s) } } });
const idParam = { name: "id", in: "path", required: true, schema: { type: "string" } };
const ok = { "200": { description: "OK" } };

export function openApiDocument() {
	return {
		openapi: "3.1.0",
		info: {
			title: "Jobtrail API",
			version: "1",
			description:
				"Send an API key from the Agents page as `Authorization: Bearer <key>`. Set `X-Jobtrail-Client: extension` or `agent` to record where an application came from.",
		},
		components: {
			securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
		},
		security: [{ bearer: [] }],
		paths: {
			"/api/v1/me": { get: { summary: "Who this key belongs to", responses: ok } },
			"/api/v1/export": {
				get: {
					summary: "Everything this account owns",
					description:
						"Applications with timelines and notes, resumes, the profile, activity, and uploaded files as base64. The same file as Download my data in Settings.",
					responses: ok,
				},
			},
			"/api/v1/overview": {
				get: {
					summary: "Where the search stands",
					description:
						"Counts per stage, saved postings with no priority yet, high-priority postings not applied to, applications that have gone quiet, and recent changes by keys.",
					responses: ok,
				},
			},
			"/api/v1/activity": {
				get: {
					summary: "Recent changes made with API keys",
					parameters: [
						{ name: "applicationId", in: "query", schema: { type: "string" } },
						{ name: "limit", in: "query", schema: { type: "integer", maximum: 200 } },
					],
					responses: ok,
				},
			},
			"/api/v1/applications": {
				get: {
					summary: "List applications",
					parameters: [
						{ name: "q", in: "query", schema: { type: "string" }, description: "Matches company or role" },
						{ name: "status", in: "query", schema: { type: "string", enum: stages } },
						{ name: "url", in: "query", schema: { type: "string" }, description: "Find the application for a posting" },
						{ name: "archived", in: "query", schema: { type: "boolean" } },
						{ name: "priority", in: "query", schema: { type: "string", enum: priorities } },
						{
							name: "untriaged",
							in: "query",
							schema: { type: "boolean" },
							description: "Saved postings with no priority",
						},
					],
					responses: ok,
				},
				post: {
					summary: "Add an application",
					requestBody: jsonBody(applicationInput),
					responses: { "201": { description: "Created" } },
				},
			},
			"/api/v1/applications/capture": {
				post: {
					summary: "Add or update the application for a posting URL",
					description:
						"For the browser extension: the same posting is never added twice, and its status only moves forward from saved.",
					requestBody: jsonBody(applicationInput),
					responses: { "200": { description: "Updated" }, "201": { description: "Created" } },
				},
			},
			"/api/v1/applications/{id}": {
				parameters: [idParam],
				get: { summary: "Get an application with its timeline", responses: ok },
				patch: { summary: "Change an application", requestBody: jsonBody(applicationPatch), responses: ok },
				delete: { summary: "Delete an application and its files", responses: { "204": { description: "Deleted" } } },
			},
			"/api/v1/applications/{id}/notes": {
				parameters: [idParam],
				post: {
					summary: "Add a dated note, signed with the key's name, after the existing notes",
					requestBody: jsonBody(z.object({ note: z.string().min(1).max(20_000) })),
					responses: { "201": { description: "Added" } },
				},
			},
			"/api/v1/applications/{id}/stages/{stage}": {
				parameters: [idParam, { name: "stage", in: "path", required: true, schema: { type: "string", enum: stages } }],
				put: {
					summary: "Set or clear the date a stage was reached",
					requestBody: jsonBody(z.object({ date: z.iso.date().nullable() })),
					responses: ok,
				},
			},
			"/api/v1/applications/{id}/documents": {
				parameters: [idParam],
				get: { summary: "List attached files", responses: ok },
				post: {
					summary: "Attach a file, such as the resume you sent",
					requestBody: {
						required: true,
						content: {
							"multipart/form-data": {
								schema: {
									type: "object",
									required: ["file"],
									properties: {
										file: { type: "string", format: "binary" },
										kind: { type: "string", enum: ["resume", "cover_letter", "other"] },
									},
								},
							},
						},
					},
					responses: { "201": { description: "Created" } },
				},
			},
			"/api/v1/documents/{id}": {
				parameters: [idParam],
				get: { summary: "Download a file", responses: ok },
				delete: { summary: "Delete a file", responses: { "204": { description: "Deleted" } } },
			},
			"/api/v1/resumes": {
				get: {
					summary: "List resumes",
					parameters: [
						{ name: "applicationId", in: "query", schema: { type: "string" } },
						{ name: "base", in: "query", schema: { type: "boolean" }, description: "Only base resumes" },
					],
					responses: ok,
				},
				post: {
					summary: "Save a resume (Markdown)",
					requestBody: jsonBody(resumeInput),
					responses: { "201": { description: "Created" } },
				},
			},
			"/api/v1/resumes/{id}": {
				parameters: [idParam],
				get: { summary: "Get a resume", responses: ok },
				put: { summary: "Replace a resume", requestBody: jsonBody(resumeInput), responses: ok },
				delete: { summary: "Delete a resume", responses: { "204": { description: "Deleted" } } },
			},
			"/api/v1/profile": {
				get: { summary: "The autofill profile", responses: ok },
				put: { summary: "Replace the autofill profile", requestBody: jsonBody(profileSchema), responses: ok },
			},
		},
	};
}
