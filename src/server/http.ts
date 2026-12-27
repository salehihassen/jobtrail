import { z } from "zod";
import type { Source } from "#/lib/domain";
import { NotFoundError } from "./applications";
import { app } from "./context";
import { UploadError } from "./documents";
import { PeopleError } from "./members";

// Shared plumbing for the token-authenticated endpoints (/api/v1, /mcp),
// which the browser extension, scripts and AI agents call from other hosts.

// Bearer tokens, never cookies, so any origin may call these: a page can't
// borrow someone's session through them.
const corsHeaders = {
	"access-control-allow-origin": "*",
	"access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
	"access-control-allow-headers":
		"authorization, content-type, x-jobtrail-client, mcp-protocol-version, mcp-session-id",
	"access-control-max-age": "86400",
};

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
	return Response.json(body, { status, headers: { ...corsHeaders, ...headers } });
}

export function problem(status: number, message: string, details?: unknown): Response {
	return json({ error: { message, ...(details ? { details } : {}) } }, status);
}

export function preflight(): Response {
	return new Response(null, { status: 204, headers: corsHeaders });
}

export function withCors(response: Response): Response {
	const headers = new Headers(response.headers);
	for (const [key, value] of Object.entries(corsHeaders)) headers.set(key, value);
	return new Response(response.body, { status: response.status, headers });
}

// filename= must be ASCII; filename*= carries the real name.
export function contentDisposition(filename: string): string {
	const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
	const encoded = encodeURIComponent(filename).replace(
		/['()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export interface Caller {
	app: Awaited<ReturnType<typeof app>>;
	userId: string;
	source: Source;
	// The API key's name, shown with everything the caller changes.
	actor: string | null;
}

export async function authenticate(request: Request): Promise<Caller | Response> {
	const header = request.headers.get("authorization") ?? "";
	const key = header.match(/^Bearer\s+(\S+)$/i)?.[1];
	if (!key) return problem(401, "Send an API key as Authorization: Bearer <key>. Create one under Settings.");
	const context = await app();
	const result = await context.auth.api.verifyApiKey({ body: { key } }).catch(() => null);
	if (!result?.valid || !result.key) {
		const limited = result?.error?.code === "RATE_LIMITED";
		return problem(limited ? 429 : 401, limited ? "Too many requests for this key." : "This API key is not valid.");
	}
	const client = request.headers.get("x-jobtrail-client");
	const source: Source = client === "extension" || client === "agent" ? client : "api";
	return { app: context, userId: result.key.referenceId, source, actor: result.key.name ?? null };
}

// Maps the errors services throw on bad input to HTTP answers.
export function errorResponse(error: unknown): Response {
	if (error instanceof z.ZodError) return problem(400, "The request is not valid.", z.flattenError(error));
	if (error instanceof NotFoundError) return problem(404, error.message);
	if (error instanceof UploadError || error instanceof RequestError) return problem(400, error.message);
	if (error instanceof PeopleError) return problem(409, error.message);
	if (error instanceof SyntaxError) return problem(400, "The request body is not valid JSON.");
	console.error(error);
	return problem(500, "Something went wrong on the server.");
}

// A mistake the caller can fix, explained in its message.
export class RequestError extends Error {}

// The message an agent sees when a tool fails. Expected errors explain
// themselves; anything else is logged and kept vague.
export function rpcSafe(error: unknown): string {
	if (error instanceof z.ZodError) return z.prettifyError(error);
	if (
		error instanceof NotFoundError ||
		error instanceof UploadError ||
		error instanceof RequestError ||
		error instanceof PeopleError
	) {
		return error.message;
	}
	console.error(error);
	return "The tool failed on the server.";
}
