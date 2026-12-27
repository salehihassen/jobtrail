import { createFileRoute } from "@tanstack/react-router";

// Liveness: the process is serving requests.
export const Route = createFileRoute("/healthz")({
	server: { handlers: { GET: () => new Response("ok") } },
});
