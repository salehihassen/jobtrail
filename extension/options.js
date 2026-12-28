// @ts-check
import { call, connection, serverUrl } from "./api.js";

const form = /** @type {HTMLFormElement} */ (document.getElementById("connect"));
const result = /** @type {HTMLElement} */ (document.getElementById("result"));
const disconnect = /** @type {HTMLButtonElement} */ (document.getElementById("disconnect"));
const autoTrack = /** @type {HTMLInputElement} */ (document.getElementById("autoTrack"));
const field = (/** @type {string} */ name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));

/** @param {string} text @param {"ok" | "error"} tone */
function say(text, tone) {
	result.hidden = false;
	result.className = `status ${tone}`;
	result.textContent = text;
}

async function load() {
	const conn = await connection();
	if (conn) {
		field("server").value = conn.server;
		field("key").value = conn.key;
		disconnect.hidden = false;
	}
	const { autoTrack: on } = await chrome.storage.local.get("autoTrack");
	autoTrack.checked = on !== false;
}

form.addEventListener("submit", async (event) => {
	event.preventDefault();
	let server;
	try {
		server = serverUrl(field("server").value);
	} catch {
		say("That doesn't look like a web address.", "error");
		return;
	}
	const key = field("key").value.trim();
	try {
		const me = await call({ server, key }, "me");
		await chrome.storage.local.set({ server, key });
		field("server").value = server;
		disconnect.hidden = false;
		say(`Connected to ${new URL(server).host}${me?.key ? ` as "${me.key}"` : ""}.`, "ok");
	} catch (error) {
		say(error instanceof Error ? error.message : String(error), "error");
	}
});

disconnect.addEventListener("click", async () => {
	await chrome.storage.local.remove(["server", "key"]);
	form.reset();
	disconnect.hidden = true;
	say("Disconnected. The key still works until you revoke it on the Agents page.", "ok");
});

autoTrack.addEventListener("change", () => chrome.storage.local.set({ autoTrack: autoTrack.checked }));

load();
