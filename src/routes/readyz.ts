import { createFileRoute } from "@tanstack/react-router";
import { sql } from "kysely";
import { app } from "#/server/context";

// Readiness: migrations ran and the database and file storage answer.
export const Route = createFileRoute("/readyz")({
	server: {
		handlers: {
			GET: async () => {
				try {
					const { db, storage } = await app();
					await sql`select 1`.execute(db);
					await storage.check();
					return new Response("ready");
				} catch (error) {
					console.error("Not ready:", error);
					return new Response("not ready", { status: 503 });
				}
			},
		},
	},
});
