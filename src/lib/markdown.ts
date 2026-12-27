import { Marked, type Tokens } from "marked";
import { stripComments } from "#/lib/comments";

// Resumes are Markdown. Raw HTML is shown as text and only web and mail
// links are kept, so rendering one can never run script. <!-- comments -->
// are dropped, and every line break is kept, as people expect in a resume.
const escapeHtml = (text: string) =>
	text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

const marked = new Marked({
	gfm: true,
	breaks: true,
	renderer: {
		html: ({ text }: Tokens.HTML | Tokens.Tag) => escapeHtml(text),
		link({ href, tokens }: Tokens.Link) {
			const text = this.parser.parseInline(tokens);
			return /^(https?:|mailto:)/i.test(href)
				? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${text}</a>`
				: text;
		},
		image: ({ text }: Tokens.Image) => escapeHtml(text),
	},
});

export function renderMarkdown(source: string): string {
	return marked.parse(stripComments(source), { async: false });
}
