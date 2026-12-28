// @ts-check
import { call, connection, serverUrl } from "./api.js";

const form = /** @type {HTMLFormElement} */ (document.getElementById("connect"));
const result = /** @type {HTMLElement} */ (document.getElementById("result"));
const disconnect = /** @type {HTMLButtonElement} */ (document.getElementById("disconnect"));
const autoTrack = /** @type {HTMLInputElement} */ (document.getElementById("autoTrack"));
const field = (/** @type {string} */ name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));

/** @param {string} text @param {"ok" | "error"} tone */
function say(text, tone) {
	result.className = `status ${tone}`;
	result.textContent = text;
}

/** Connected: the key stays saved but never goes back into the page. */
function showConnected(/** @type {string} */ server) {
	field("server").value = server;
	field("key").value = "";
	field("key").required = false;
	field("key").placeholder = "Saved. Paste a new key to replace it.";
	disconnect.hidden = false;
}

async function load() {
	const conn = await connection();
	if (conn) showConnected(conn.server);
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
	const key = field("key").value.trim() || (await connection())?.key || "";
	const button = /** @type {HTMLButtonElement} */ (form.querySelector("button[type=submit]"));
	button.disabled = true;
	say("Checking the key…", "ok");
	try {
		const me = await call({ server, key }, "me");
		await chrome.storage.local.set({ server, key });
		showConnected(server);
		say(`Connected to ${new URL(server).host}${me?.key ? ` as "${me.key}"` : ""}.`, "ok");
	} catch (error) {
		say(error instanceof Error ? error.message : String(error), "error");
	} finally {
		button.disabled = false;
	}
});

disconnect.addEventListener("click", async () => {
	await chrome.storage.local.remove(["server", "key"]);
	form.reset();
	field("key").required = true;
	field("key").placeholder = "jt_…";
	disconnect.hidden = true;
	say("Disconnected. The key still works until you revoke it on the Agents page.", "ok");
});

autoTrack.addEventListener("change", () => chrome.storage.local.set({ autoTrack: autoTrack.checked }));

load();
