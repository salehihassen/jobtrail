import { z } from "zod";

// Shared by the server, the web app, the REST API and the MCP tools.

export const stages = [
	"saved",
	"applied",
	"screen",
	"interviewing",
	"offer",
	"withdrawn",
	"ghosted",
	"rejected",
] as const;
export type Stage = (typeof stages)[number];

export const stageLabels = {
	saved: "Saved",
	applied: "Applied",
	screen: "Screen",
	interviewing: "Interviewing",
	offer: "Offer",
	withdrawn: "Withdrawn",
	ghosted: "Ghosted",
	rejected: "Rejected",
} satisfies Record<Stage, string>;

// The forward path an application can take; the other stages end it.
export const progressStages = ["saved", "applied", "screen", "interviewing", "offer"] as const satisfies Stage[];
export const endStages = ["withdrawn", "ghosted", "rejected"] as const satisfies Stage[];

export const sources = ["manual", "extension", "api", "agent"] as const;
export type Source = (typeof sources)[number];

// How much a job matters to the job seeker, set while triaging saved postings.
export const priorities = ["high", "medium", "low"] as const;
export type Priority = (typeof priorities)[number];
export const priorityLabels = { high: "High", medium: "Medium", low: "Low" } satisfies Record<Priority, string>;

export const roles = ["admin", "member"] as const;
export type Role = (typeof roles)[number];

export const documentKinds = ["resume", "cover_letter", "other"] as const;
export type DocumentKind = (typeof documentKinds)[number];
export const documentKindLabels = {
	resume: "Resume",
	cover_letter: "Cover letter",
	other: "Other",
} satisfies Record<DocumentKind, string>;

export const resumeSources = ["editor", "ai", "agent"] as const;
export type ResumeSource = (typeof resumeSources)[number];

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
	text(max)
		.nullish()
		.transform((value) => value || null);

export const isoDate = z.iso.date();

export const applicationInput = z.object({
	company: text(200).min(1, "Add the company"),
	title: text(200).min(1, "Add the role"),
	location: optionalText(200),
	jobType: optionalText(100),
	salary: optionalText(100),
	url: z
		.url({ protocol: /^https?$/ })
		.max(2000)
		.nullish()
		.or(z.literal("").transform(() => null))
		.transform((value) => value ?? null),
	description: optionalText(100_000),
	notes: text(100_000).optional(),
	status: z.enum(stages).default("saved"),
	favorite: z.boolean().optional(),
	priority: z.enum(priorities).nullish(),
	// When the application reached its status; defaults to today.
	date: isoDate.optional(),
});
export type ApplicationInput = z.input<typeof applicationInput>;

export const applicationPatch = applicationInput
	.omit({ status: true, date: true })
	.partial()
	.extend({
		status: z.enum(stages).optional(),
		archived: z.boolean().optional(),
	});
export type ApplicationPatch = z.input<typeof applicationPatch>;

export const stageDateInput = z.object({
	stage: z.enum(stages),
	// null removes the stage from the timeline.
	date: isoDate.nullable(),
});

export const listFilter = z.object({
	archived: z.boolean().default(false),
	q: z.string().trim().max(200).optional(),
	status: z.enum(stages).optional(),
	url: z.string().max(2000).optional(),
	priority: z.enum(priorities).optional(),
	// Saved postings nobody has set a priority for yet.
	untriaged: z.boolean().optional(),
});
export type ListFilter = z.input<typeof listFilter>;

export const resumeInput = z.object({
	name: text(200).min(1, "Name the resume"),
	content: z.string().max(200_000),
	applicationId: z.string().nullish(),
	source: z.enum(resumeSources).default("editor"),
});

// What a browser extension needs to fill in an application form. Every field
// is optional; answers cover the free-text questions forms keep asking.
export const profileSchema = z.object({
	firstName: text(100).optional(),
	lastName: text(100).optional(),
	preferredName: text(100).optional(),
	email: text(200).optional(),
	phone: text(50).optional(),
	location: text(200).optional(),
	linkedin: text(500).optional(),
	github: text(500).optional(),
	website: text(500).optional(),
	workAuthorization: text(200).optional(),
	requiresSponsorship: z.boolean().optional(),
	willingToRelocate: z.boolean().optional(),
	salaryExpectation: text(100).optional(),
	noticePeriod: text(100).optional(),
	pronouns: text(50).optional(),
	answers: z
		.array(z.object({ question: text(500).min(1), answer: text(5000) }))
		.max(200)
		.default([]),
});
export type Profile = z.infer<typeof profileSchema>;

// Today in the local time zone (the browser's, or the server's TZ).
export function today(): string {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
