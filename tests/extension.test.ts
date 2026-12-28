// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from "vitest";

// The extension's page script: reading postings and filling application
// forms. It runs as a plain script in the page, so it's loaded the same way.
interface Page {
	extract(doc?: Document, href?: string): Record<string, string>;
	fill(profile: Record<string, unknown>, doc?: Document): { filled: string[] };
	postingUrl(href: string): string;
	isApplicationPage(href: string): boolean;
	trackingSystem(host: string): string | null;
	track(options: {
		doc?: Document;
		href?: () => string;
		send: (posting: Record<string, string>) => Promise<boolean>;
		enabled?: () => boolean;
		trustedOnly?: boolean;
		settleMs?: number;
	}): void;
}
let page: Page;

beforeAll(async () => {
	// @ts-expect-error: a plain script with no type declarations; Page above describes what it adds.
	await import("../extension/page.js");
	page = (globalThis as unknown as { jobtrailPage: Page }).jobtrailPage;
});

const load = (html: string) => {
	document.head.innerHTML = "";
	document.body.innerHTML = html;
	return document;
};

describe("reading a posting", () => {
	it("prefers the page's JobPosting data", () => {
		const doc = load("");
		document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify({
			"@context": "https://schema.org",
			"@graph": [
				{ "@type": "Organization", name: "Ignore me" },
				{
					"@type": "JobPosting",
					title: "Senior Platform Engineer",
					hiringOrganization: { "@type": "Organization", name: "Acme Robotics" },
					jobLocation: [
						{ "@type": "Place", address: { addressLocality: "Toronto", addressRegion: "ON", addressCountry: "CA" } },
					],
					employmentType: "FULL_TIME",
					baseSalary: {
						"@type": "MonetaryAmount",
						currency: "CAD",
						value: { minValue: 150000, maxValue: 180000, unitText: "YEAR" },
					},
					description: "<p>Build things.</p><ul><li>Go</li><li>Kubernetes</li></ul>",
				},
			],
		})}</script>`;
		const posting = page.extract(doc, "https://boards.greenhouse.io/acme/jobs/123?gh_src=x#app");
		expect(posting).toMatchObject({
			url: "https://boards.greenhouse.io/acme/jobs/123?gh_src=x",
			title: "Senior Platform Engineer",
			company: "Acme Robotics",
			location: "Toronto, ON, CA",
			jobType: "full time",
			salary: "CAD 150,000–180,000 per year",
		});
		expect(posting.description).toBe("Build things.\n• Go\n• Kubernetes");
	});

	it("says Remote for a remote posting", () => {
		const doc = load("");
		document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify({
			"@type": "JobPosting",
			title: "Engineer",
			hiringOrganization: "Remote Co",
			jobLocationType: "TELECOMMUTE",
		})}</script>`;
		expect(page.extract(doc, "https://example.com/jobs/1")).toMatchObject({ company: "Remote Co", location: "Remote" });
	});

	it("reads Lever's layout and points at the posting, not the form", () => {
		const doc = load(`
			<div class="posting-headline"><h2>Data Engineer</h2></div>
			<div class="posting-categories"><div class="location">Berlin</div></div>
			<div class="content">We move data.</div>`);
		document.title = "Northwind - Data Engineer";
		expect(page.extract(doc, "https://jobs.lever.co/northwind/abc-123/apply")).toMatchObject({
			url: "https://jobs.lever.co/northwind/abc-123",
			title: "Data Engineer",
			company: "Northwind",
			location: "Berlin",
			description: "We move data.",
		});
	});

	it("falls back to the page's title tags on other sites", () => {
		const doc = load("<h1>Ignored when og:title exists</h1>");
		document.head.innerHTML = `
			<meta property="og:title" content="Product Designer">
			<meta property="og:site_name" content="Globex">
			<meta name="description" content="Design at Globex.">`;
		expect(page.extract(doc, "https://careers.globex.example/jobs/9")).toMatchObject({
			title: "Product Designer",
			company: "Globex",
			description: "Design at Globex.",
		});
	});

	it("trims application-form paths off tracking-system addresses", () => {
		expect(
			page.postingUrl("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote/Engineer_R1/apply/applyManually"),
		).toBe("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote/Engineer_R1");
		expect(page.postingUrl("https://jobs.ashbyhq.com/acme/uuid-1/application")).toBe(
			"https://jobs.ashbyhq.com/acme/uuid-1",
		);
	});
});

describe("filling a form", () => {
	const profile = {
		firstName: "Ada",
		lastName: "Lovelace",
		email: "ada@example.com",
		phone: "+1 555 0100",
		linkedin: "https://linkedin.com/in/ada",
		github: "https://github.com/ada",
		website: "https://ada.dev",
		requiresSponsorship: false,
		answers: [{ question: "Why do you want to work here?", answer: "Because of the engines." }],
	};

	it("fills empty fields from the profile and saved answers, the way typing would", () => {
		const doc = load(`
			<form>
				<label for="fn">First name *</label><input id="fn" name="first_name">
				<label>Last name <input name="last_name"></label>
				<input type="email" name="email" aria-label="Email address">
				<div class="field"><label>Phone</label><input name="phone" type="tel"></div>
				<label>LinkedIn Profile <input name="urls[LinkedIn]"></label>
				<label>GitHub <input name="urls[GitHub]"></label>
				<label>Portfolio or website <input name="urls[Portfolio]"></label>
				<label>Why do you want to work here? <textarea name="q1"></textarea></label>
				<label>Will you now or in the future require visa sponsorship?
					<select name="sponsor"><option value="">Select…</option><option value="1">Yes</option><option value="0">No</option></select>
				</label>
			</form>`);
		let inputEvents = 0;
		doc.addEventListener("input", () => inputEvents++, true);

		const { filled } = page.fill(profile, doc);
		const value = (name: string) => (doc.querySelector(`[name="${name}"]`) as HTMLInputElement).value;
		expect(value("first_name")).toBe("Ada");
		expect(value("last_name")).toBe("Lovelace");
		expect(value("email")).toBe("ada@example.com");
		expect(value("phone")).toBe("+1 555 0100");
		expect(value("urls[LinkedIn]")).toBe("https://linkedin.com/in/ada");
		expect(value("urls[GitHub]")).toBe("https://github.com/ada");
		expect(value("urls[Portfolio]")).toBe("https://ada.dev");
		expect(value("q1")).toBe("Because of the engines.");
		expect(value("sponsor")).toBe("0");
		expect(filled).toHaveLength(9);
		expect(inputEvents).toBe(9);
	});

	it("leaves alone what it shouldn't touch", () => {
		const doc = load(`
			<label>Email <input name="email" value="already@typed.com"></label>
			<label>First name <input name="hidden_first" style="display:none"></label>
			<label>Password <input type="password" name="password"></label>
			<label>Company name <input name="company"></label>
			<label>Resume <input type="file" name="resume"></label>
			<label>Last name <input name="ro" readonly></label>`);
		const { filled } = page.fill(profile, doc);
		expect(filled).toEqual([]);
		expect((doc.querySelector('[name="email"]') as HTMLInputElement).value).toBe("already@typed.com");
		expect((doc.querySelector('[name="company"]') as HTMLInputElement).value).toBe("");
	});

	it("puts the full name in a single name field", () => {
		const doc = load(`<label>Full name <input name="name" autocomplete="name"></label>`);
		page.fill(profile, doc);
		expect((doc.querySelector('[name="name"]') as HTMLInputElement).value).toBe("Ada Lovelace");
	});
});

describe("reading edge cases", () => {
	it("matches tracking systems by exact host, not lookalikes", () => {
		expect(page.trackingSystem("boards.greenhouse.io")).toBe("greenhouse");
		expect(page.trackingSystem("mygreenhouse.io")).toBeNull();
		expect(page.trackingSystem("notlever.co")).toBeNull();
		expect(page.trackingSystem("acme.wd5.myworkdayjobs.com")).toBe("workday");
	});

	it("skips salaries that aren't numbers and title parts that aren't there", () => {
		const doc = load("<h1>Engineer</h1>");
		document.title = "Engineer";
		document.head.innerHTML += `<script type="application/ld+json">${JSON.stringify({
			"@type": "JobPosting",
			title: "Engineer",
			hiringOrganization: "Acme",
			baseSalary: { currency: "USD", value: { value: "Competitive" } },
		})}</script>`;
		expect(page.extract(doc, "https://jobs.lever.co/acme/x").salary).toBe("");
		load("<div class='posting-headline'><h2>Engineer</h2></div>");
		document.title = "Just a title";
		expect(page.extract(document, "https://jobs.lever.co/acme-robotics/x").company).toBe("Acme Robotics");
	});

	it("names a Workday company after its tenant", () => {
		const doc = load('<h2 data-automation-id="jobPostingHeader">Analyst</h2>');
		expect(page.extract(doc, "https://acme.wd5.myworkdayjobs.com/en-US/External/job/X_R1/apply").company).toBe("Acme");
	});

	it("keeps fields within the server's limits", () => {
		const doc = load("");
		document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify({
			"@type": "JobPosting",
			title: "Engineer",
			hiringOrganization: "Acme",
			employmentType: "x".repeat(150),
		})}</script>`;
		const posting = page.extract(doc, `https://example.com/jobs/1?${"a=1&".repeat(600)}`);
		expect(posting.jobType?.length).toBe(100);
		expect(posting.url).toBe("https://example.com/jobs/1");
	});
});

describe("filling a form carefully", () => {
	const profile = {
		firstName: "Ada",
		lastName: "Lovelace",
		email: "ada@example.com",
		phone: "+1 555 0100",
		website: "https://ada.dev",
		noticePeriod: "2 weeks",
		requiresSponsorship: false,
		answers: [{ question: "How did you hear about this position?", answer: "A friend" }],
	};
	const value = (doc: Document, name: string) => (doc.querySelector(`[name="${name}"]`) as HTMLInputElement).value;

	it("skips fields inside hidden sections", () => {
		const doc = load('<div style="display:none"><label>First name <input name="first"></label></div>');
		expect(page.fill(profile, doc).filled).toEqual([]);
	});

	it("doesn't borrow another field's label", () => {
		const doc = load(`
			<fieldset><legend>Contact</legend>
				<label for="phone">Phone</label><input id="phone" name="phone">
				<input id="notes" name="notes">
			</fieldset>`);
		page.fill(profile, doc);
		expect(value(doc, "phone")).toBe("+1 555 0100");
		expect(value(doc, "notes")).toBe("");
	});

	it("checks exclusions against names and placeholders too", () => {
		const doc = load(`
			<input name="company_website" placeholder="Website">
			<input name="phone_country_code" aria-label="Phone">
			<input name="reference_full_name" placeholder="Full name">`);
		expect(page.fill(profile, doc).filled).toEqual([]);
	});

	it("picks No, not an option that merely starts with it", () => {
		const doc = load(`<label>Do you require sponsorship?
			<select name="s"><option value="">Choose</option><option value="na">Not applicable</option><option value="no">No, I don't</option></select>
		</label>`);
		page.fill(profile, doc);
		expect(value(doc, "s")).toBe("no");
	});

	it("doesn't answer a short label with a longer saved question, or fill history dates", () => {
		const doc = load(`
			<label>Position <input name="position"></label>
			<div class="field"><label>Work experience start date</label><input name="exp_start"></div>
			<label>How did you hear about this position? <input name="heard"></label>`);
		page.fill(profile, doc);
		expect(value(doc, "position")).toBe("");
		expect(value(doc, "exp_start")).toBe("");
		expect(value(doc, "heard")).toBe("A friend");
	});
});

describe("noticing a submitted application", () => {
	const application = `
		<form id="f"><input type="email" name="email" value="ada@example.com"><input name="first_name" value="Ada">
		<button type="submit">Submit application</button></form>`;
	const setup = (html: string, href: string) => {
		const doc = load(html);
		const sent: Record<string, string>[] = [];
		page.track({
			doc,
			href: () => href,
			trustedOnly: false,
			settleMs: 0,
			send: async (posting) => {
				sent.push(posting);
				return true;
			},
		});
		return { doc, sent };
	};
	const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
	const submit = (doc: Document) => {
		const form = doc.querySelector("form") as HTMLFormElement;
		form.addEventListener("submit", (event) => event.preventDefault(), { once: true });
		form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
	};

	it("knows application pages from search and sign-in pages", () => {
		expect(page.isApplicationPage("https://boards.greenhouse.io/acme/jobs/123")).toBe(true);
		expect(page.isApplicationPage("https://boards.greenhouse.io/acme")).toBe(false);
		expect(page.isApplicationPage("https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-123456789abc/apply")).toBe(true);
		expect(page.isApplicationPage("https://jobs.lever.co/acme?team=eng")).toBe(false);
		expect(
			page.isApplicationPage("https://acme.wd5.myworkdayjobs.com/en-US/External/job/X_R1/apply/applyManually"),
		).toBe(true);
		expect(page.isApplicationPage("https://acme.wd5.myworkdayjobs.com/en-US/External/login")).toBe(false);
	});

	it("reports an application form once", async () => {
		const { doc, sent } = setup(application, "https://boards.greenhouse.io/acme/jobs/123");
		submit(doc);
		submit(doc);
		await settle();
		expect(sent).toHaveLength(1);
	});

	it("ignores a search form on the same site", async () => {
		const { doc, sent } = setup(
			'<form><input name="q"><button type="submit">Submit</button></form>',
			"https://boards.greenhouse.io/acme/jobs/123",
		);
		submit(doc);
		await settle();
		expect(sent).toEqual([]);
	});

	it("ignores forms on pages that aren't applications", async () => {
		const { doc, sent } = setup(application, "https://boards.greenhouse.io/acme");
		submit(doc);
		await settle();
		expect(sent).toEqual([]);
	});

	it("waits out the page's own checks and skips a submit they rejected", async () => {
		const { doc, sent } = setup(application, "https://boards.greenhouse.io/acme/jobs/123");
		doc.querySelector("input")?.setAttribute("aria-invalid", "true");
		submit(doc);
		await settle();
		expect(sent).toEqual([]);
	});

	it("tracks each posting in a single-page site", async () => {
		let href = "https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4000-8000-123456789abc/application";
		const doc = load(application);
		const sent: string[] = [];
		page.track({
			doc,
			href: () => href,
			trustedOnly: false,
			settleMs: 0,
			send: async (posting) => {
				sent.push(posting.url ?? "");
				return true;
			},
		});
		submit(doc);
		href = "https://jobs.ashbyhq.com/acme/9f8e7d6c-0000-4000-8000-123456789abc/application";
		submit(doc);
		await settle();
		expect(sent).toHaveLength(2);
	});

	it("ignores synthetic events when it should, and stops when tracking is off", async () => {
		const doc = load(application);
		const sent: unknown[] = [];
		let on = true;
		const send = async (posting: unknown) => {
			sent.push(posting);
			return true;
		};
		page.track({ doc, href: () => "https://boards.greenhouse.io/acme/jobs/1", settleMs: 0, send });
		submit(doc);
		await settle();
		expect(sent).toEqual([]);
		const other = load(application);
		page.track({
			doc: other,
			href: () => "https://boards.greenhouse.io/acme/jobs/2",
			trustedOnly: false,
			settleMs: 0,
			enabled: () => on,
			send,
		});
		on = false;
		submit(other);
		await settle();
		expect(sent).toEqual([]);
	});
});
