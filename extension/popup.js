// @ts-check
import { applicationLink, call, capture, connection } from "./api.js";

/** @type {Record<string, string>} */
const stageLabels = {
	saved: "Saved",
	applied: "Applied",
	screen: "Screen",
	interviewing: "Interviewing",
	offer: "Offer",
	withdrawn: "Withdrawn",
	ghosted: "Ghosted",
	rejected: "Rejected",
};

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const form = /** @type {HTMLFormElement} */ ($("posting"));
const message = $("message");

/** @param {string} text @param {"ok" | "error" | ""} [tone] @param {{ href: string, label: string }} [link] */
function say(text, tone = "", link) {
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
	if (!loaded) await chrome.scripting.executeScript({ target, files: ["page.js"] });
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
	if (!tab?.url || !/^https?:/.test(tab.url) || new URL(tab.url).origin === new URL(conn.server).origin) {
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

	// Already tracked? Say so, show its current stage, and save edits to it.
	const statusField = /** @type {HTMLSelectElement} */ (form.elements.namedItem("status"));
	/** @type {{ id: string, status: string } | undefined} */
	let existing;
	try {
		const found = await call(conn, `applications?url=${encodeURIComponent(posting.url ?? "")}`);
		existing = found?.applications?.[0];
		if (existing) {
			const stage = stageLabels[existing.status] ?? existing.status;
			if (![...statusField.options].some((o) => o.value === existing?.status)) {
				statusField.add(new Option(stage, existing.status));
			}
			statusField.value = existing.status;
			say(`Already tracked: ${stage}.`, "ok", { href: applicationLink(conn, existing.id), label: "Open" });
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
			const status = String(data.get("status") ?? "saved");
			if (existing) {
				// Your edits win over what's tracked; capture only fills gaps.
				const patch = { company: edited.company, title: edited.title, location: edited.location || null };
				const updated = await call(conn, `applications/${encodeURIComponent(existing.id)}`, {
					method: "PATCH",
					json: status === existing.status ? patch : { ...patch, status },
				});
				existing = { id: existing.id, status: updated.status ?? status };
				say("Updated.", "ok", { href: applicationLink(conn, existing.id), label: "Open in Jobtrail" });
			} else {
				const { application } = await capture(conn, edited, status === "applied" ? "applied" : "saved");
				existing = { id: application.id, status: application.status };
				/** @type {HTMLButtonElement} */ ($("save")).textContent = "Update in Jobtrail";
				say("Saved.", "ok", { href: applicationLink(conn, application.id), label: "Open in Jobtrail" });
			}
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
