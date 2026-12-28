// @ts-check
import { applicationLink, call, capture, connection } from "./api.js";

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const form = /** @type {HTMLFormElement} */ ($("posting"));
const message = $("message");

/** @param {string} text @param {"ok" | "error" | ""} [tone] @param {{ href: string, label: string }} [link] */
function say(text, tone = "", link) {
	message.hidden = false;
	message.className = `status ${tone}`;
	message.textContent = text;
	if (link) {
		const a = document.createElement("a");
		a.href = link.href;
		a.target = "_blank";
		a.textContent = link.label;
		message.append(" ", a);
	}
}

/** @type {Record<string, string>} */
let posting = {};
/** @type {number | undefined} */
let tabId;

/** Loads page.js into the tab (once) and runs one of its functions there. */
async function inPage(/** @type {string} */ fn, /** @type {unknown[]} */ args = []) {
	if (tabId === undefined) throw new Error("No tab");
	const target = { tabId };
	const [{ result: loaded }] = await chrome.scripting.executeScript({
		target,
		func: () => Boolean(/** @type {any} */ (globalThis).jobtrailPage),
	});
	if (!loaded) {
		// Mark it as injected so it doesn't also watch for submits on sites
		// that aren't listed tracking systems.
		await chrome.scripting.executeScript({
			target,
			func: () => {
				/** @type {any} */ (globalThis).jobtrailInjected = true;
			},
		});
		await chrome.scripting.executeScript({ target, files: ["page.js"] });
	}
	const [{ result }] = await chrome.scripting.executeScript({
		target,
		args: /** @type {[string, unknown[]]} */ ([fn, args]),
		func: (/** @type {string} */ name, /** @type {unknown[]} */ values) =>
			/** @type {any} */ (globalThis).jobtrailPage[name](...values),
	});
	return result;
}

async function start() {
	const conn = await connection();
	if (!conn) {
		$("setup").hidden = false;
		return;
	}
	// popup.html?tab=<id> works on that tab instead, for opening the popup as
	// a page (and for tests, which can't click the toolbar button).
	const forced = Number(new URLSearchParams(location.search).get("tab"));
	const [tab] = forced
		? [await chrome.tabs.get(forced)]
		: await chrome.tabs.query({ active: true, currentWindow: true });
	tabId = tab?.id;
	if (!tab?.url || !/^https?:/.test(tab.url) || tab.url.startsWith(conn.server)) {
		$("unsupported").hidden = false;
		return;
	}
	try {
		posting = await inPage("extract");
	} catch {
		$("unsupported").hidden = false;
		return;
	}
	form.hidden = false;
	for (const name of ["company", "title", "location"]) {
		/** @type {HTMLInputElement} */ (form.elements.namedItem(name)).value = posting[name] ?? "";
	}
	$("where").textContent = `Saves to ${new URL(conn.server).host}`;

	// Already tracked? Say so, and default to its current stage.
	try {
		const found = await call(conn, `applications?url=${encodeURIComponent(posting.url ?? "")}`);
		const existing = found?.applications?.[0];
		if (existing) {
			say(`Already tracked as ${existing.status}.`, "ok", { href: applicationLink(conn, existing.id), label: "Open" });
			/** @type {HTMLButtonElement} */ ($("save")).textContent = "Update in Jobtrail";
		}
	} catch (error) {
		say(error instanceof Error ? error.message : String(error), "error");
	}

	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const button = /** @type {HTMLButtonElement} */ ($("save"));
		button.disabled = true;
		try {
			const edited = { ...posting };
			for (const name of ["company", "title", "location"]) edited[name] = String(data.get(name) ?? "").trim();
			const status = data.get("status") === "applied" ? "applied" : "saved";
			const { application, created } = await capture(conn, edited, status);
			say(created ? "Saved." : "Updated.", "ok", {
				href: applicationLink(conn, application.id),
				label: "Open in Jobtrail",
			});
		} catch (error) {
			say(error instanceof Error ? error.message : String(error), "error");
		} finally {
			button.disabled = false;
		}
	});

	$("fill").addEventListener("click", async () => {
		const button = /** @type {HTMLButtonElement} */ ($("fill"));
		button.disabled = true;
		try {
			const profile = await call(conn, "profile");
			const { filled } = await inPage("fill", [profile]);
			if (filled.length === 0) {
				say("Nothing to fill: the fields are filled already, or your profile doesn't cover them.", "");
			} else {
				say(
					`Filled ${filled.length} field${filled.length === 1 ? "" : "s"}, outlined in green. Check them before you submit.`,
					"ok",
				);
			}
		} catch (error) {
			say(error instanceof Error ? error.message : String(error), "error");
		} finally {
			button.disabled = false;
		}
	});
}

start();
