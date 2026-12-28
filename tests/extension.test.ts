// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from "vitest";

// The extension's page script: reading postings and filling application
// forms. It runs as a plain script in the page, so it's loaded the same way.
interface Page {
	extract(doc?: Document, href?: string): Record<string, string>;
	fill(profile: Record<string, unknown>, doc?: Document): { filled: string[] };
	postingUrl(href: string): string;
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
