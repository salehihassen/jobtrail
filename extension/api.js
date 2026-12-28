// @ts-check
// Talks to the person's own Jobtrail server with their API key. Shared by
// the popup and options pages (as a module) and the background script.

/** @typedef {{ server: string, key: string }} Connection */

/** The saved server and key, or null before setup. */
export async function connection() {
	const { server, key } = await chrome.storage.local.get(["server", "key"]);
	return typeof server === "string" && typeof key === "string" && server && key ? { server, key } : null;
}

/** "jobs.example.com/" → "https://jobs.example.com"; keeps http:// for local servers. */
export function serverUrl(/** @type {string} */ input) {
	const value = input.trim();
	const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
	return url.origin + url.pathname.replace(/\/+$/, "");
}

/**
 * Calls /api/v1/<path>. Throws an Error with the server's message when the
 * request fails.
 * @param {Connection} conn
 * @param {string} path
 * @param {RequestInit & { json?: unknown }} [init]
 */
export async function call(conn, path, init = {}) {
	const { json, ...rest } = init;
	let response;
	try {
		response = await fetch(`${conn.server}/api/v1/${path}`, {
			signal: AbortSignal.timeout(15_000),
			...rest,
			headers: {
				authorization: `Bearer ${conn.key}`,
				"x-jobtrail-client": "extension",
				...(json === undefined ? {} : { "content-type": "application/json" }),
			},
			body: json === undefined ? rest.body : JSON.stringify(json),
		});
	} catch {
		throw new Error(`Couldn't reach ${new URL(conn.server).host}. Check the address and that the server is up.`);
	}
	const body = await response.json().catch(() => null);
	if (!response.ok) {
		if (response.status === 401) throw new Error("The server didn't accept this key. It may have been revoked.");
		throw new Error(body?.error?.message ?? `The server answered ${response.status}.`);
	}
	return body;
}

/**
 * Adds a posting, or updates it if it's already tracked.
 * @param {Connection} conn
 * @param {Record<string, string>} posting
 * @param {"saved" | "applied"} status
 * @returns {Promise<{ application: { id: string, company: string, title: string, status: string }, created: boolean }>}
 */
export function capture(conn, posting, status) {
	const body = Object.fromEntries(Object.entries(posting).filter(([, value]) => value));
	return call(conn, "applications/capture", { method: "POST", json: { ...body, status } });
}

/** The tracker page for one application. */
export const applicationLink = (/** @type {Connection} */ conn, /** @type {string} */ id) =>
	`${conn.server}/?id=${encodeURIComponent(id)}`;
