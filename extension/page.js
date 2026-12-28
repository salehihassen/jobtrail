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
			if (url.hostname.endsWith("lever.co")) url.pathname = url.pathname.replace(/\/apply\/?$/, "");
			if (url.hostname === "jobs.ashbyhq.com") url.pathname = url.pathname.replace(/\/application\/?$/, "");
			if (url.hostname.endsWith("myworkdayjobs.com")) url.pathname = url.pathname.replace(/\/apply(\/.*)?$/, "");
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
		const min = value.minValue ?? value.value;
		const max = value.maxValue;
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
		if (host.endsWith("greenhouse.io")) {
			out.title ||= text(".app-title, .job__title h1, h1", doc);
			out.company ||= text(".company-name", doc).replace(/^at\s+/i, "");
			out.location ||= text(".location, .job__location", doc);
			out.description ||= text("#content, .job__description", doc);
		} else if (host.endsWith("lever.co")) {
			out.title ||= text(".posting-headline h2", doc);
			out.location ||= text(".posting-categories .location, .sort-by-location", doc);
			out.description ||= text(".posting-page .section-wrapper, .content", doc);
			out.company ||= clean(doc.title.split(" - ")[0]);
		} else if (host === "jobs.ashbyhq.com") {
			out.title ||= text("h1", doc);
			out.company ||= clean(doc.title.split(" @ ").pop());
		} else if (host.endsWith("myworkdayjobs.com")) {
			out.title ||= text('[data-automation-id="jobPostingHeader"]', doc);
			out.location ||= text('[data-automation-id="locations"] dd', doc);
			out.description ||= text('[data-automation-id="jobPostingDescription"]', doc);
		} else if (host.endsWith("linkedin.com")) {
			out.title ||= text(".job-details-jobs-unified-top-card__job-title, .top-card-layout__title", doc);
			out.company ||= text(".job-details-jobs-unified-top-card__company-name, .topcard__org-name-link", doc);
			out.description ||= text("#job-details, .description__text", doc);
		}

		out.title ||= meta("og:title", doc) || text("h1", doc) || clean(doc.title);
		out.company ||= meta("og:site_name", doc) || host.replace(/^(www|jobs|careers|boards)\./, "");
		out.description ||= meta("description", doc) || meta("og:description", doc);
		out.description = out.description.slice(0, 100_000);
		for (const key of /** @type {const} */ (["company", "title", "location", "jobType", "salary"])) {
			out[key] = out[key].slice(0, 200);
		}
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
			match: /^\s*(full|legal|your)?\s*name\s*\*?\s*$|full.?name|legal.?name/i,
			avoid: /company|employer|school|university|reference|first|last|preferred|user/i,
		},
		{ key: "preferredName", autocomplete: ["nickname"], match: /preferred.?name|nickname/i },
		{ key: "email", autocomplete: ["email"], match: /e-?mail/i },
		{
			key: "phone",
			autocomplete: ["tel", "tel-national"],
			match: /phone|mobile|\btel\b/i,
			avoid: /extension|country/i,
		},
		{ key: "linkedin", match: /linked.?in/i },
		{ key: "github", match: /git.?hub/i },
		{
			key: "website",
			autocomplete: ["url"],
			match: /website|portfolio|personal.?(site|page|url)|blog/i,
			avoid: /linked.?in|git.?hub|company/i,
		},
		{
			key: "location",
			match: /^(current\s+)?(location|city)\b|where are you (based|located)|city.*(state|country)/i,
			avoid: /relocat|office|prefer/i,
		},
		{ key: "pronouns", match: /pronoun/i },
		{ key: "salaryExpectation", match: /salary|compensation|pay expectation/i },
		{ key: "noticePeriod", match: /notice period|earliest start|available to start|start date/i },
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

	/** Everything a field says about itself: its label, name, placeholder and question. */
	function describe(/** @type {HTMLElement} */ el, doc = document) {
		const parts = [];
		const id = el.getAttribute("id");
		if (id) parts.push(doc.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent);
		parts.push(el.closest("label")?.textContent);
		const labelledBy = el.getAttribute("aria-labelledby");
		if (labelledBy) for (const ref of labelledBy.split(/\s+/)) parts.push(doc.getElementById(ref)?.textContent);
		parts.push(el.getAttribute("aria-label"), el.getAttribute("placeholder"));
		// Questions often sit in the field's wrapper rather than in a <label>.
		const wrapper = el.closest(".field, .application-question, [data-automation-id^='formField'], fieldset, li");
		const legend = wrapper?.querySelector("legend, label, .application-label, .text");
		if (legend && !legend.contains(el)) parts.push(legend.textContent);
		const label = clean(parts.filter(Boolean).join(" "));
		return { label, hint: [label, el.getAttribute("name"), id].filter(Boolean).join(" ") };
	}

	function visible(/** @type {HTMLElement} */ el) {
		if (el.closest("[hidden], [aria-hidden='true']")) return false;
		const style = el.ownerDocument.defaultView?.getComputedStyle(el);
		return !style || (style.display !== "none" && style.visibility !== "hidden");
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
			options.find((o) => normalize(o.text).startsWith(target)) ??
			options.find((o) => target.length > 3 && normalize(o.text).includes(target));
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

			const { label, hint } = describe(el, doc);
			const autocomplete = (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/).pop() ?? "";
			const field =
				profileFields.find((f) => f.autocomplete?.includes(autocomplete)) ??
				profileFields.find((f) => f.match.test(hint) && !f.avoid?.test(label));
			let value = field ? valueFor(field.key, profile) : "";
			if (!value) {
				// A saved answer whose question matches this field's question.
				const asked = normalize(label);
				value =
					(asked.length >= 8 &&
						answers.find((a) => asked.includes(a.question) || a.question.includes(asked))?.answer) ||
					"";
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
	let reported = false;

	function report() {
		if (reported) return;
		reported = true;
		const posting = extract();
		chrome.runtime.sendMessage({ type: "applied", posting }).catch(() => {
			reported = false;
		});
	}

	function watchForSubmit() {
		// A form's submit event fires only after the browser's own checks pass.
		document.addEventListener("submit", () => report(), true);
		// Single-page forms (Ashby, Workday) submit from a button without a form.
		document.addEventListener(
			"click",
			(event) => {
				const target = /** @type {Element | null} */ (event.target);
				const button = target?.closest?.("button, input[type=submit], [role=button]");
				if (!button) return;
				const label = clean(button.textContent || button.getAttribute("value") || button.getAttribute("aria-label"));
				if (submitButton.test(label) && !button.closest("form")) report();
			},
			true,
		);
	}

	g.jobtrailPage = { extract, fill, postingUrl, htmlToText };

	// Loaded by manifest.json on a tracking system: watch for the submit if the
	// person left automatic tracking on.
	if (typeof chrome !== "undefined" && chrome.storage?.local && !g.jobtrailInjected) {
		chrome.storage.local
			.get("autoTrack")
			.then(({ autoTrack }) => {
				if (autoTrack !== false) watchForSubmit();
			})
			.catch(() => {});
	}
})();
