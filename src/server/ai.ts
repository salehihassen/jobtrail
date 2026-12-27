import { z } from "zod";
import type { Config } from "./config";

// Drafts a tailored resume through any OpenAI-compatible chat endpoint
// (CLIProxyAPI, Ollama, LiteLLM, OpenAI). The server makes the call, so the
// key never reaches a browser. Without AI_* settings this feature is off and
// people bring a resume from their own agent instead.

const completion = z.object({
	choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
});

const instructions = `You tailor resumes to a job posting.
Rewrite the resume so its most relevant experience leads, using the posting's own terms where the resume supports them.
Never invent employers, titles, dates, degrees, metrics or skills that the resume does not state.
Keep it to the same length or shorter. Reply with only the resume, in Markdown, with no commentary.`;

export class AiError extends Error {}

export async function tailorResume(
	config: Config,
	input: { resume: string; company: string; title: string; description: string | null },
	send: typeof fetch = fetch,
): Promise<string> {
	const { AI_BASE_URL, AI_API_KEY, AI_MODEL } = config;
	if (!AI_BASE_URL || !AI_MODEL) throw new AiError("AI tailoring is not configured on this server.");
	if (!input.description) throw new AiError("Add the job description first; tailoring works from it.");

	const response = await send(`${AI_BASE_URL.replace(/\/+$/, "")}/chat/completions`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(AI_API_KEY ? { authorization: `Bearer ${AI_API_KEY}` } : {}),
		},
		body: JSON.stringify({
			model: AI_MODEL,
			messages: [
				{ role: "system", content: instructions },
				{
					role: "user",
					content: `Job: ${input.title} at ${input.company}\n\n<posting>\n${input.description}\n</posting>\n\n<resume>\n${input.resume}\n</resume>`,
				},
			],
		}),
		signal: AbortSignal.timeout(180_000),
	});
	if (!response.ok) throw new AiError(`The AI provider answered ${response.status}.`);
	const parsed = completion.safeParse(await response.json());
	const content = parsed.success ? parsed.data.choices[0]?.message.content?.trim() : undefined;
	if (!content) throw new AiError("The AI provider returned no resume.");
	return content.replace(/^```(?:markdown|md)?\n([\s\S]*)\n```$/, "$1");
}
