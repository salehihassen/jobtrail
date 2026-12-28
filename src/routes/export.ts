import { createFileRoute } from "@tanstack/react-router";
import { app } from "#/server/context";
import { exportAccount } from "#/server/export";

// "Download my data" for the signed-in web app; API clients use /api/v1/export.
export const Route = createFileRoute("/export")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const context = await app();
				const session = await context.auth.api.getSession({ headers: request.headers });
				if (!session) return new Response("Sign in to download your data.", { status: 401 });
				const data = await exportAccount(context.db, context.storage, session.user.id);
				const day = data.exportedAt.slice(0, 10);
				return new Response(JSON.stringify(data, null, 2), {
					headers: {
						"content-type": "application/json; charset=utf-8",
						"content-disposition": `attachment; filename="jobtrail-export-${day}.json"`,
						"cache-control": "private, no-store",
					},
				});
			},
		},
	},
});
