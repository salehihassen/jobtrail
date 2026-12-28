// @ts-check
// Records an application when page.js sees one submitted, and shows the
// result on the toolbar icon. Chrome runs this as a service worker, Firefox
// as a background script.

/** Hosts whose content script may report an application (see manifest.json). */
const trackingHosts = ["greenhouse.io", "lever.co", "myworkdayjobs.com"];
const fromTrackingSystem = (/** @type {string | undefined} */ url) => {
	try {
		const host = new URL(url ?? "").hostname;
		return host === "jobs.ashbyhq.com" || trackingHosts.some((d) => host === d || host.endsWith(`.${d}`));
	} catch {
		return false;
	}
};

const postingFields = ["url", "company", "title", "location", "jobType", "salary", "description"];

/** Only the posting's known text fields, or null if it isn't one. */
function postingOf(/** @type {unknown} */ value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const record = /** @type {Record<string, unknown>} */ (value);
	/** @type {Record<string, string>} */
	const posting = {};
	for (const field of postingFields) {
		const text = record[field];
		if (typeof text === "string" && text) posting[field] = text;
	}
	return posting.company && posting.title ? posting : null;
}

/** @param {number | undefined} tabId @param {string} text @param {string} color */
async function badge(tabId, text, color) {
	if (tabId === undefined) return;
	await chrome.action.setBadgeBackgroundColor({ tabId, color });
	await chrome.action.setBadgeText({ tabId, text });
}

// The badge belongs to the page it was shown on.
chrome.tabs.onUpdated.addListener((tabId, change) => {
	if (change.url) chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
});

/** @returns {Promise<boolean>} whether the application was recorded */
async function recordApplied(/** @type {Record<string, string>} */ posting, /** @type {number | undefined} */ tabId) {
	const { server, key, autoTrack } = await chrome.storage.local.get(["server", "key", "autoTrack"]);
	if (autoTrack === false || typeof server !== "string" || typeof key !== "string" || !server || !key) return false;
	try {
		const response = await fetch(`${server}/api/v1/applications/capture`, {
			method: "POST",
			signal: AbortSignal.timeout(15_000),
			headers: {
				authorization: `Bearer ${key}`,
				"content-type": "application/json",
				"x-jobtrail-client": "extension",
			},
			body: JSON.stringify({ ...posting, status: "applied" }),
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		await badge(tabId, "✓", "#16a34a");
		return true;
	} catch (error) {
		console.warn("Jobtrail couldn't record the application", error);
		await badge(tabId, "!", "#dc2626");
		return false;
	}
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	if (message?.type !== "applied" || sender.id !== chrome.runtime.id) return false;
	const posting = postingOf(message.posting);
	if (!posting || !fromTrackingSystem(sender.tab?.url)) {
		sendResponse({ ok: false });
		return false;
	}
	recordApplied(posting, sender.tab?.id).then((ok) => sendResponse({ ok }));
	// Keeps the reply open until the request finishes.
	return true;
});

// First install: open setup.
chrome.runtime.onInstalled.addListener(({ reason }) => {
	if (reason === "install") chrome.runtime.openOptionsPage();
});
