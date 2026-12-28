// @ts-check
// Records an application when page.js sees one submitted, and shows the
// result on the toolbar icon. Chrome runs this as a service worker,
// Firefox as a background script.

/** @typedef {{ type: "applied", posting: Record<string, string> }} AppliedMessage */

async function connection() {
	const { server, key } = await chrome.storage.local.get(["server", "key"]);
	return typeof server === "string" && typeof key === "string" && server && key ? { server, key } : null;
}

/** @param {number | undefined} tabId @param {string} text @param {string} color */
async function badge(tabId, text, color) {
	if (tabId === undefined) return;
	await chrome.action.setBadgeBackgroundColor({ tabId, color });
	await chrome.action.setBadgeText({ tabId, text });
	setTimeout(() => chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {}), 8000);
}

/** @param {AppliedMessage} message @param {chrome.runtime.MessageSender} sender */
async function recordApplied(message, sender) {
	const conn = await connection();
	if (!conn) return;
	const tabId = sender.tab?.id;
	const body = Object.fromEntries(Object.entries(message.posting).filter(([, value]) => value));
	try {
		const response = await fetch(`${conn.server}/api/v1/applications/capture`, {
			method: "POST",
			signal: AbortSignal.timeout(15_000),
			headers: {
				authorization: `Bearer ${conn.key}`,
				"content-type": "application/json",
				"x-jobtrail-client": "extension",
			},
			body: JSON.stringify({ ...body, status: "applied" }),
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const result = await response.json();
		await chrome.storage.session?.set({ lastApplied: { ...result, at: Date.now() } }).catch(() => {});
		await badge(tabId, "✓", "#16a34a");
	} catch (error) {
		console.warn("Jobtrail couldn't record the application", error);
		await badge(tabId, "!", "#dc2626");
	}
}

chrome.runtime.onMessage.addListener((message, sender) => {
	if (message?.type === "applied" && sender.id === chrome.runtime.id) recordApplied(message, sender);
	return false;
});

// First install: open setup.
chrome.runtime.onInstalled.addListener(({ reason }) => {
	if (reason === "install") chrome.runtime.openOptionsPage();
});
