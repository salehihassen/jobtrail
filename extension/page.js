// @ts-check
// Runs in job pages. On the applicant tracking systems listed in
// manifest.json it loads with the page and notices when you submit an
// application; anywhere else the popup injects it to read the posting or fill
// a form. It reads and fills the page only; it never submits anything.

/**
 * @typedef {{ url: string, company: string, title: string, location: string, jobType: string, salary: string, description: string }} Posting
 * @typedef {Record<string, unknown> & { answers?: { question: string, answer: string }[] }} Profile
 */

(() => {
	const g = /** @type {any} */ (globalThis);
	if (g.jobtrailPage) return;

	const clean = (/** @type {unknown} */ value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

	/** This exact host or one of its subdomains, never a lookalike such as notlever.co. */
	const onHost = (/** @type {string} */ host, /** @type {string} */ domain) =>
		host === domain || host.endsWith(`.${domain}`);

	/** The tracking system a host belongs to, if it's one the extension knows. */
	function trackingSystem(/** @type {string} */ host) {
		if (onHost(host, "greenhouse.io")) return "greenhouse";
		if (onHost(host, "lever.co")) return "lever";
		if (host === "jobs.ashbyhq.com") return "ashby";
		if (onHost(host, "myworkdayjobs.com")) return "workday";
		return null;
	}

	/** Text of an HTML fragment, keeping paragraph and list breaks. */
	function htmlToText(/** @type {string} */ html) {
		// An inert document: nothing in the markup loads or runs.
		const parsed = new DOMParser().parseFromString(
			html.replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, "$&\n").replace(/<li[^>]*>/gi, "$&• "),
			"text/html",
		);
		return (parsed.body.textContent ?? "")
			.split("\n")
			.map((line) => line.replace(/[ \t ]+/g, " ").trim())
			.join("\n")
			.replace(/\n{3,}/g, "\n\n")
			.trim();
	}

	/** The posting's own address: application-form suffixes and fragments removed. */
	function postingUrl(/** @type {string} */ href) {
		try {
			const url = new URL(href);
			url.hash = "";
			if (onHost(url.hostname, "lever.co")) url.pathname = url.pathname.replace(/\/apply\/?$/, "");
			if (url.hostname === "jobs.ashbyhq.com") url.pathname = url.pathname.replace(/\/application\/?$/, "");
			if (onHost(url.hostname, "myworkdayjobs.com")) url.pathname = url.pathname.replace(/\/apply(\/.*)?$/, "");
			return url.toString();
		} catch {
			return href;
		}
	}

	/** Every JobPosting in the page's JSON-LD, however it is nested. */
	function jobPostings(doc = document) {
		/** @type {any[]} */
		const found = [];
		const visit = (/** @type {any} */ node) => {
			if (!node || typeof node !== "object") return;
			if (Array.isArray(node)) return node.forEach(visit);
			const type = node["@type"];
			if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) found.push(node);
			if (node["@graph"]) visit(node["@graph"]);
		};
		for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
			try {
				visit(JSON.parse(script.textContent ?? ""));
			} catch {
				// Some sites ship broken JSON-LD; the selectors below still work.
			}
		}
		return found;
	}

	function placeOf(/** @type {any} */ posting) {
		if (posting.jobLocationType === "TELECOMMUTE") return "Remote";
		const places = [posting.jobLocation].flat().filter(Boolean);
		const names = places.map((place) => {
			const a = place.address ?? place;
			if (typeof a === "string") return a;
			return [a.addressLocality, a.addressRegion, a.addressCountry?.name ?? a.addressCountry]
				.map(clean)
				.filter(Boolean)
				.join(", ");
		});
		return [...new Set(names.filter(Boolean))].join("; ");
	}

	function salaryOf(/** @type {any} */ posting) {
		const pay = posting.baseSalary ?? posting.estimatedSalary;
		if (!pay || typeof pay !== "object") return clean(pay);
		const value = pay.value ?? pay;
		const number = (/** @type {unknown} */ n) =>
			n == null || n === "" ? null : Number.isFinite(Number(n)) ? Number(n) : null;
		const min = number(value.minValue ?? value.value);
		const max = number(value.maxValue);
		if (min == null) return "";
		const amount = (/** @type {number} */ n) => Number(n).toLocaleString("en-US");
		const range = max != null && max !== min ? `${amount(min)}–${amount(max)}` : amount(min);
		const unit = clean(value.unitText ?? pay.unitText).toLowerCase();
		return [clean(pay.currency), range, unit && `per ${unit}`].filter(Boolean).join(" ");
	}

	const text = (/** @type {string} */ selector, doc = document) => clean(doc.querySelector(selector)?.textContent);
	const meta = (/** @type {string} */ name, doc = document) =>
		clean(doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute("content"));

	/** What a job page says about the role. Empty strings where it says nothing. */
	function extract(doc = document, href = location.href) {
		const url = postingUrl(href);
		const host = new URL(url).hostname;
		/** @type {Posting} */
		const out = { url, company: "", title: "", location: "", jobType: "", salary: "", description: "" };

		const [ld] = jobPostings(doc);
		if (ld) {
			out.title = clean(ld.title);
			const org = ld.hiringOrganization;
			out.company = clean(typeof org === "string" ? org : org?.name);
			out.location = placeOf(ld);
			out.jobType = clean([ld.employmentType].flat().join(", ")).replace(/_/g, " ").toLowerCase();
			out.salary = salaryOf(ld);
			if (typeof ld.description === "string") out.description = htmlToText(ld.description);
		}

		// Applicant tracking systems whose pages lack (or trim) JSON-LD.
		const system = trackingSystem(host);
		/** The part of the page title before or after a separator, only if it's there. */
		const titlePart = (/** @type {string} */ separator, /** @type {"first" | "last"} */ which) => {
			const parts = doc.title.split(separator);
			return parts.length > 1 ? clean(which === "first" ? parts[0] : parts[parts.length - 1]) : "";
		};
		if (system === "greenhouse") {
			out.title ||= text(".app-title, .job__title h1, h1", doc);
			out.company ||= text(".company-name", doc).replace(/^at\s+/i, "");
			out.location ||= text(".location, .job__location", doc);
			out.description ||= text("#content, .job__description", doc);
		} else if (system === "lever") {
			out.title ||= text(".posting-headline h2", doc);
			out.location ||= text(".posting-categories .location, .sort-by-location", doc);
			out.description ||= text(".posting-page .section-wrapper, .content", doc);
			out.company ||= titlePart(" - ", "first");
		} else if (system === "ashby") {
			out.title ||= text("h1", doc);
			out.company ||= titlePart(" @ ", "last");
		} else if (system === "workday") {
			out.title ||= text('[data-automation-id="jobPostingHeader"]', doc);
			out.location ||= text('[data-automation-id="locations"] dd', doc);
			out.description ||= text('[data-automation-id="jobPostingDescription"]', doc);
			// acme.wd5.myworkdayjobs.com: the tenant is the company.
			const tenant = host.split(".")[0] ?? "";
			out.company ||= meta("og:site_name", doc) || tenant.charAt(0).toUpperCase() + tenant.slice(1);
		} else if (onHost(host, "linkedin.com")) {
			out.title ||= text(".job-details-jobs-unified-top-card__job-title, .top-card-layout__title", doc);
			out.company ||= text(".job-details-jobs-unified-top-card__company-name, .topcard__org-name-link", doc);
			out.description ||= text("#job-details, .description__text", doc);
		}

		out.title ||= meta("og:title", doc) || text("h1", doc) || clean(doc.title);
		// On a tracking system the first path segment is the company's board,
		// as in jobs.lever.co/acme.
		const board = system && system !== "workday" ? (new URL(url).pathname.split("/")[1] ?? "") : "";
		const boardName = board.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
		out.company ||= meta("og:site_name", doc) || boardName || host.replace(/^(www|jobs|careers|boards)\./, "");
		out.description ||= meta("description", doc) || meta("og:description", doc);
		// The server's limits for each field.
		out.description = out.description.slice(0, 100_000);
		for (const key of /** @type {const} */ (["company", "title", "location"])) out[key] = out[key].slice(0, 200);
		for (const key of /** @type {const} */ (["jobType", "salary"])) out[key] = out[key].slice(0, 100);
		if (out.url.length > 2000) out.url = out.url.split("?")[0] ?? "";
		if (out.url.length > 2000) out.url = "";
		return out;
	}

	// ---- Autofill -----------------------------------------------------------

	/** @type {{ key: string, autocomplete?: string[], match: RegExp, avoid?: RegExp }[]} */
	const profileFields = [
		{ key: "firstName", autocomplete: ["given-name"], match: /first.?name|given.?name|\bfname\b|forename/i },
		{ key: "lastName", autocomplete: ["family-name"], match: /last.?name|family.?name|surname|\blname\b/i },
		{
			key: "fullName",
			autocomplete: ["name"],
			match: /^\s*(full|legal|your|candidate)?\s*name\s*\*?\s*$|full.?name|legal.?name|candidate.?name/i,
			avoid: /company|employer|school|university|reference|referr|manager|first|last|middle|preferred|user|file/i,
		},
		{ key: "preferredName", autocomplete: ["nickname"], match: /preferred.?name|nickname/i },
		{ key: "email", autocomplete: ["email"], match: /e-?mail/i, avoid: /reference|referr|manager|confirm/i },
		{
			key: "phone",
			autocomplete: ["tel", "tel-national"],
			match: /phone|mobile|\btel\b/i,
			avoid: /extension|country|code|type|reference|referr/i,
		},
		{ key: "linkedin", match: /linked.?in/i, avoid: /company|reference|referr/i },
		{ key: "github", match: /git.?hub/i, avoid: /company|reference|referr/i },
		{
			key: "website",
			autocomplete: ["url"],
			match: /website|portfolio|personal.?(site|page|url)|blog/i,
			avoid: /linked.?in|git.?hub|company|employer|reference|referr/i,
		},
		{
			key: "location",
			match: /^(current\s+)?(location|city)\b|where are you (based|located)|city.*(state|country)/i,
			avoid: /relocat|office|prefer/i,
		},
		{ key: "pronouns", match: /pronoun/i },
		{ key: "salaryExpectation", match: /salary|compensation|pay expectation/i },
		// Not "start date" on its own: work and education history ask that too.
		{
			key: "noticePeriod",
			match: /notice period|earliest (possible )?start|available to start|when can you start/i,
			avoid: /experience|employment|education|school|degree|position held/i,
		},
		{ key: "workAuthorization", match: /authori[sz]ed to work|work authori[sz]ation|right to work|eligible to work/i },
		{ key: "requiresSponsorship", match: /sponsor/i },
		{ key: "willingToRelocate", match: /relocat/i },
	];

	const normalize = (/** @type {string} */ value) =>
		value
			.toLowerCase()
			.replace(/[^a-z0-9 ]+/g, " ")
			.replace(/\s+/g, " ")
			.trim();

	/**
	 * What a field says about itself. `label` is what a person reads (its own
	 * label, or failing that its wrapper's question); `attrs` is its name, id
	 * and placeholder; `hint` is both.
	 */
	function describe(/** @type {HTMLElement} */ el, doc = document) {
		const own = [];
		const id = el.getAttribute("id");
		if (id) own.push(doc.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent);
		own.push(el.closest("label")?.textContent);
		const labelledBy = el.getAttribute("aria-labelledby");
		if (labelledBy) for (const ref of labelledBy.split(/\s+/)) own.push(doc.getElementById(ref)?.textContent);
		own.push(el.getAttribute("aria-label"));
		let label = clean(own.filter(Boolean).join(" "));
		if (!label) {
			// Questions often sit in the field's wrapper instead of a <label>. Use one
			// only if it doesn't belong to another field, and only a fieldset's own
			// legend.
			const wrapper = el.closest(".field, .application-question, [data-automation-id^='formField'], fieldset, li");
			const question =
				wrapper instanceof HTMLFieldSetElement
					? wrapper.querySelector(":scope > legend")
					: [...(wrapper?.querySelectorAll("label, .application-label, .text") ?? [])].find((candidate) => {
							const target = candidate.getAttribute("for");
							return !candidate.contains(el) && (!target || target === id);
						});
			label = clean(question?.textContent);
		}
		const attrs = [el.getAttribute("name"), id, el.getAttribute("placeholder")].filter(Boolean).join(" ");
		return { label, attrs, hint: [label, attrs].filter(Boolean).join(" ") };
	}

	function visible(/** @type {HTMLElement} */ el) {
		if (el.closest("[hidden], [aria-hidden='true'], [inert]")) return false;
		if (
			typeof el.checkVisibility === "function" &&
			!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
		) {
			return false;
		}
		// display isn't inherited, so look at every ancestor too.
		const view = el.ownerDocument.defaultView;
		for (let node = /** @type {Element | null} */ (el); node; node = node.parentElement) {
			const style = view?.getComputedStyle(node);
			if (style && (style.display === "none" || style.visibility === "hidden")) return false;
		}
		return true;
	}

	/** Sets a value the way typing would, so React and other frameworks notice. */
	function setValue(
		/** @type {HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement} */ el,
		/** @type {string} */ value,
	) {
		const proto = Object.getPrototypeOf(el);
		const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
		if (setter) setter.call(el, value);
		else el.value = value;
		el.dispatchEvent(new Event("input", { bubbles: true }));
		el.dispatchEvent(new Event("change", { bubbles: true }));
		el.dispatchEvent(new Event("blur", { bubbles: true }));
	}

	function chooseOption(/** @type {HTMLSelectElement} */ select, /** @type {string} */ wanted) {
		const target = normalize(wanted);
		if (!target) return false;
		const options = [...select.options].filter((o) => o.value !== "");
		const option =
			options.find((o) => normalize(o.text) === target) ??
			// Whole words only: "No" means "No, I don't", not "Not applicable".
			options.find((o) => normalize(o.text).startsWith(`${target} `)) ??
			options.find((o) => target.length > 3 && ` ${normalize(o.text)} `.includes(` ${target} `));
		if (!option) return false;
		setValue(select, option.value);
		return true;
	}

	/** The profile value a field asks for, as text. */
	function valueFor(/** @type {string} */ key, /** @type {Profile} */ profile) {
		if (key === "fullName") return clean([profile.firstName, profile.lastName].filter(Boolean).join(" "));
		const value = profile[key];
		if (typeof value === "boolean") return value ? "Yes" : "No";
		return clean(value);
	}

	/**
	 * Fills empty fields from the profile and saved answers. Returns what it
	 * filled. Never touches fields that already have a value, files,
	 * passwords or hidden fields, and never submits.
	 */
	function fill(/** @type {Profile} */ profile, doc = document) {
		/** @type {string[]} */
		const filled = [];
		const answers = (profile.answers ?? [])
			.map((a) => ({ question: normalize(a.question), answer: a.answer }))
			.filter((a) => a.question.length >= 8 && a.answer);
		const elements = /** @type {(HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[]} */ ([
			...doc.querySelectorAll("input, textarea, select"),
		]);
		for (const el of elements) {
			if (el.disabled || ("readOnly" in el && el.readOnly) || !visible(el)) continue;
			const type = el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase();
			if (!["text", "email", "tel", "url", "search", "textarea", "select", "select-one"].includes(type)) continue;
			if (el.value.trim() !== "") continue;

			const { label, attrs, hint } = describe(el, doc);
			const autocomplete = (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/).pop() ?? "";
			const field =
				profileFields.find((f) => f.autocomplete?.includes(autocomplete)) ??
				profileFields.find((f) => (f.match.test(label) || f.match.test(attrs)) && !f.avoid?.test(hint));
			let value = field ? valueFor(field.key, profile) : "";
			if (!value) {
				// A saved answer to this question: the field asks the saved question,
				// or a close variant of at least four words.
				const asked = normalize(label);
				value =
					answers.find(
						(a) => asked.includes(a.question) || (asked.split(" ").length >= 4 && a.question.includes(asked)),
					)?.answer ?? "";
			}
			if (!value) continue;
			if (el instanceof HTMLSelectElement) {
				if (!chooseOption(el, value)) continue;
			} else {
				setValue(el, value);
			}
			el.style.outline = "2px solid #22c55e";
			el.style.outlineOffset = "1px";
			el.addEventListener("input", () => el.style.removeProperty("outline"), { once: true });
			filled.push(label || hint);
		}
		return { filled };
	}

	// ---- Noticing a submitted application ----------------------------------

	const submitButton = /^\s*(submit|send)(\s+(my|your))?(\s+application)?\s*$/i;

	/**
	 * Pages where an application is submitted: a posting or its apply flow,
	 * not job search, sign-in or job-alert pages on the same host.
	 */
	function isApplicationPage(/** @type {string} */ href) {
		const url = new URL(href);
		const path = url.pathname;
		switch (trackingSystem(url.hostname)) {
			case "greenhouse":
				return /\/jobs\/\d+/.test(path) || path.includes("job_app") || url.searchParams.has("gh_jid");
			case "lever":
				return /^\/[^/]+\/[0-9a-f-]{36}(\/apply)?\/?$/i.test(path);
			case "ashby":
				return /^\/[^/]+\/[0-9a-f-]{36}(\/application)?\/?$/i.test(path);
			case "workday":
				return /\/job\/.+\/apply/.test(path);
			default:
				return false;
		}
	}

	/** A form (or page section) that asks what an application asks: an email, and a name or a resume. */
	function isApplicationForm(/** @type {ParentNode} */ root) {
		const has = (/** @type {string} */ selector) => root.querySelector(selector) !== null;
		const email = has(
			'input[type="email"], input[autocomplete~="email"], input[name*="email" i], input[id*="email" i]',
		);
		const person =
			has('input[type="file"]') ||
			has('input[autocomplete~="name"], input[autocomplete~="given-name"], input[name*="name" i], input[id*="name" i]');
		return email && person;
	}

	const flagged = (/** @type {ParentNode} */ root) => root.querySelector('[aria-invalid="true"]') !== null;

	/**
	 * Watches for an application being submitted and calls send once per
	 * posting. send resolves to whether it was recorded; if not, a later submit
	 * tries again.
	 * @param {{
	 *   doc?: Document,
	 *   href?: () => string,
	 *   send: (posting: Posting) => Promise<boolean>,
	 *   enabled?: () => boolean,
	 *   trustedOnly?: boolean,
	 *   settleMs?: number,
	 * }} options
	 */
	function track({
		doc = document,
		href = () => location.href,
		send,
		enabled = () => true,
		trustedOnly = true,
		settleMs = 2000,
	}) {
		/** @type {Set<string>} */
		const reported = new Set();

		/** The posting as it is when the person submits, before any navigation. */
		const current = () => extract(doc, href());

		function report(/** @type {Posting} */ posting) {
			if (reported.has(posting.url)) return;
			reported.add(posting.url);
			send(posting)
				.then((ok) => {
					if (!ok) reported.delete(posting.url);
				})
				.catch(() => reported.delete(posting.url));
		}

		// Pages that check fields in JavaScript do it after the click or submit;
		// wait, and skip it if they flagged anything.
		function afterChecks(/** @type {ParentNode & Node} */ root) {
			const posting = current();
			setTimeout(() => {
				if (root.isConnected && flagged(root)) return;
				report(posting);
			}, settleMs);
		}

		const ready = (/** @type {Event} */ event) =>
			(!trustedOnly || event.isTrusted) && enabled() && isApplicationPage(href());

		doc.addEventListener(
			"click",
			(event) => {
				if (!ready(event)) return;
				const target = /** @type {Element | null} */ (event.target);
				const button = target?.closest?.("button, input[type=submit], [role=button]");
				if (!button || button.matches(":disabled, [aria-disabled='true']")) return;
				const label = clean(button.textContent || button.getAttribute("value") || button.getAttribute("aria-label"));
				if (!submitButton.test(label)) return;
				const form = button.closest("form");
				const root = form ?? button.closest("[role=dialog], main") ?? doc.body;
				if (!isApplicationForm(root) || (form && !form.checkValidity())) return;
				afterChecks(root);
			},
			true,
		);

		// After the page's own handlers: if none took over the submit, the browser
		// is about to leave the page, so report now.
		doc.defaultView?.addEventListener("submit", (event) => {
			if (!ready(event)) return;
			const form = event.target;
			if (!(form instanceof HTMLFormElement) || !isApplicationForm(form) || !form.checkValidity()) return;
			if (event.defaultPrevented) afterChecks(form);
			else report(current());
		});
	}

	g.jobtrailPage = { extract, fill, postingUrl, htmlToText, track, isApplicationPage, trackingSystem };

	// Loaded by manifest.json on a tracking system: track submits while the
	// person has automatic tracking on (it can change while the page is open).
	if (typeof chrome !== "undefined" && chrome.storage?.local && trackingSystem(location.hostname)) {
		let on = true;
		chrome.storage.local
			.get("autoTrack")
			.then(({ autoTrack }) => {
				on = autoTrack !== false;
			})
			.catch(() => {});
		chrome.storage.onChanged.addListener((changes, area) => {
			if (area === "local" && changes.autoTrack) on = changes.autoTrack.newValue !== false;
		});
		track({
			enabled: () => on,
			send: (posting) =>
				chrome.runtime.sendMessage({ type: "applied", posting }).then((response) => response?.ok === true),
		});
	}
})();
