import { createFileRoute } from "@tanstack/react-router";
import { handleRest } from "#/server/rest";

const handle = ({ request }: { request: Request }) => handleRest(request);

export const Route = createFileRoute("/api/v1/$")({
	server: {
		handlers: { GET: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle, OPTIONS: handle },
	},
});
