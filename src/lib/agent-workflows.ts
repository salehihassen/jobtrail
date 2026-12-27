// Ready-made agent workflows, served as MCP prompts (slash commands such as
// /mcp__jobtrail__triage in Claude Code) and listed on the Agents page.

// Workflows the job seeker can start by name. Each one is a starting message
// that tells the agent which tools to use and where to stop and ask.
export interface Prompt {
	// Something to say instead, for people who would rather just ask.
	example: string;
	title: string;
	description: string;
	arguments?: { name: string; description: string; required?: boolean }[];
	text(args: Record<string, string>): string;
}

export const workflows: Record<string, Prompt> = {
	triage: {
		example: "Which of my saved jobs should I apply to first?",
		title: "Triage saved postings",
		description: "Rank the saved postings you haven't prioritized against your resume and profile.",
		arguments: [{ name: "focus", description: "Anything to weigh, such as remote only or a salary floor" }],
		text: ({ focus }) => `Triage my saved job postings in Jobtrail.

1. Call get_overview, then search_applications with untriaged: true. Read each posting with get_application.
2. Read my base resume (list_resumes with base: true, then get_resume) and my profile (get_profile).
3. Rate each posting high, medium or low for how well it fits my experience, my stated preferences and its odds. Weigh seniority, required skills I lack, location and work authorization, and salary.${focus ? `\n   Also weigh: ${focus}` : ""}
4. Show me the ranking as a short table with a one-line reason each, and wait for my go-ahead.
5. Then save it with prioritize_applications, including the reasons. Don't archive anything unless I ask.`,
	},
	tailor_resume: {
		example: "Tailor my resume for the Acme backend role.",
		title: "Tailor a resume",
		description: "Draft a resume for one application from your base resume.",
		arguments: [{ name: "application", description: "Company, role or application id", required: true }],
		text: ({ application }) => `Tailor my resume for "${application}" in Jobtrail.

1. Find the application (search_applications, then get_application). If several match, ask me which.
2. Read my base resume with get_resume. If I have more than one, pick the closest and tell me which.
3. Rewrite it so the experience most relevant to the posting comes first, using the posting's own terms where my resume supports them. Keep it to one page. Never invent employers, titles, dates, degrees, metrics or skills the resume doesn't state, and leave out <!-- comments -->.
4. Save it with save_tailored_resume, then tell me what you changed and give me the link so I can check how it fits on the page.`,
	},
	prepare_application: {
		example: "Help me apply to the Acme role.",
		title: "Prepare an application",
		description: "Get everything ready to apply: resume, answers and a checklist. Marks it applied once you confirm.",
		arguments: [{ name: "application", description: "Company, role or application id", required: true }],
		text: ({ application }) => `Help me apply to "${application}" using Jobtrail.

1. Find the application and read it with get_application. If it has no job description, ask me to paste it or give you the posting.
2. If it has no tailored resume yet, make one as the tailor_resume workflow describes.
3. Using get_profile, draft answers to the questions this posting is likely to ask: my saved answers first, then short new drafts for anything else, marked as drafts.
4. Give me a checklist: the resume link, the answers, and anything I still need to decide.
5. Don't mark it applied yourself. Once I tell you I've submitted it, call update_application with status "applied" and the date, and add_note with what was sent.`,
	},
	review_pipeline: {
		example: "What's going on with my job search this week?",
		title: "Review my pipeline",
		description: "A weekly look at what's moving, what's gone quiet and what to do next.",
		text: () => `Review my job search in Jobtrail.

1. Call get_overview. For everything in needsFollowUp, read it with get_application.
2. Give me a short summary: counts per stage, what's moved since the recent activity, and the high-priority postings I haven't applied to yet.
3. For each quiet application, suggest one next step: a follow-up message (draft it), waiting longer, or marking it ghosted.
4. Ask before changing any stage. Record anything I decide with update_application and add_note.`,
	},
	debrief: {
		example: "I just finished the Acme phone screen. Here is how it went…",
		title: "Debrief after a conversation",
		description: "Record notes from a call or interview and update the application's stage.",
		arguments: [
			{ name: "application", description: "Company, role or application id", required: true },
			{ name: "notes", description: "What happened, in your own words" },
		],
		text: ({ application, notes }) => `I just had a conversation about "${application}". Help me record it in Jobtrail.

1. Find the application and read it with get_application.
2. ${notes ? `Here's what happened: ${notes}` : "Ask me what happened: who I spoke with, what they asked, what I said, and the next steps."}
3. Write it up as a concise note (people, key questions, how it went, next steps and dates) and save it with add_note.
4. If the stage changed, for example from Screen to Interviewing, confirm it with me, then call update_application.
5. List any follow-ups with dates.`,
	},
};

// How Claude Code names an MCP prompt as a slash command.
export const slashCommand = (name: string) => `/mcp__jobtrail__${name}`;
