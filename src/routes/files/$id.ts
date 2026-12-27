import { createFileRoute } from "@tanstack/react-router";
import { NotFoundError } from "#/server/applications";
import { app } from "#/server/context";
import { readDocument } from "#/server/documents";
import { contentDisposition } from "#/server/http";

// Downloads for the signed-in web app; API clients use /api/v1/documents.
export const Route = createFileRoute("/files/$id")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const context = await app();
				const session = await context.auth.api.getSession({ headers: request.headers });
				if (!session) return new Response("Sign in to download files.", { status: 401 });
				try {
					const { document, body } = await readDocument(context.db, context.storage, session.user.id, params.id);
					const inline = new URL(request.url).searchParams.has("view") && document.contentType === "application/pdf";
					return new Response(body, {
						headers: {
							"content-type": document.contentType,
							"content-disposition": inline ? "inline" : contentDisposition(document.filename),
							"x-content-type-options": "nosniff",
							"content-security-policy": "sandbox",
							"cache-control": "private, no-store",
						},
					});
				} catch (error) {
					if (error instanceof NotFoundError) return new Response("Not found", { status: 404 });
					throw error;
				}
			},
		},
	},
});
