import { createFileRoute } from "@tanstack/react-router";
import { app } from "#/server/context";
import { exportStream } from "#/server/export";

// "Download my data" for the signed-in web app; API clients use /api/v1/export.
export const Route = createFileRoute("/export")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				// The session cookie rides along on links from other sites too; only
				// start a download the person asked for here (or typed in).
				const site = request.headers.get("sec-fetch-site");
				if (site && site !== "same-origin" && site !== "none") {
					return new Response("Open Settings and use Download my data.", { status: 403 });
				}
				const context = await app();
				const session = await context.auth.api.getSession({ headers: request.headers });
				if (!session) return new Response("Sign in to download your data.", { status: 401 });
				const body = await exportStream(context.db, context.storage, session.user.id);
				const day = new Date().toISOString().slice(0, 10);
				return new Response(body, {
					headers: {
						"content-type": "application/json; charset=utf-8",
						"content-disposition": `attachment; filename="jobtrail-export-${day}.json"`,
						"cache-control": "private, no-store",
						"x-content-type-options": "nosniff",
					},
				});
			},
		},
	},
});
