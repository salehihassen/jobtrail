// Guesses the company from the big applicant-tracking hosts, whose URLs
// carry the company's slug: boards.greenhouse.io/acme, jobs.lever.co/acme,
// jobs.ashbyhq.com/acme, acme.wd5.myworkdayjobs.com, acme.bamboohr.com.
export function companyFromUrl(raw: string): string | null {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return null;
	}
	const host = url.hostname.toLowerCase();
	const first = url.pathname.split("/").filter(Boolean)[0];
	let slug: string | undefined;
	if (
		/(^|\.)greenhouse\.io$|(^|\.)lever\.co$|(^|\.)ashbyhq\.com$|(^|\.)workable\.com$|(^|\.)smartrecruiters\.com$/.test(
			host,
		)
	) {
		slug = first === "embed" ? (url.searchParams.get("for") ?? undefined) : first;
	} else if (/\.(myworkdayjobs|bamboohr|recruitee|breezy|teamtailor)\.com$|\.applytojob\.com$/.test(host)) {
		slug = host.split(".")[0];
	} else if (!/linkedin|indeed|glassdoor|ziprecruiter|wellfound|google|monster/.test(host)) {
		// A company's own careers site: careers.acme.com, acme.com/jobs.
		const parts = host.replace(/^(www|careers|jobs|apply)\./, "").split(".");
		slug = parts.length >= 2 ? parts[parts.length - 2] : undefined;
	}
	if (!slug) return null;
	return slug
		.replace(/[-_]+/g, " ")
		.replace(/\b\w/g, (c) => c.toUpperCase())
		.trim();
}
