import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Paper, paperSizes, ResumePages } from "#/components/ResumePages";
import { CopyButton, errorMessage, formatDay, Icon, isMac, readPref, useToast, writePref } from "#/components/ui";
import { getApplicationDetail, getResumeDetail, removeResume, writeResume } from "#/fns/tracker";
import { commentStats, type Edit, toggleBlockComment, toggleLineComment } from "#/lib/comments";
import { renderMarkdown } from "#/lib/markdown";

export const Route = createFileRoute("/_app/resumes/$id")({
	loader: async ({ params }) => {
		const resume = await getResumeDetail({ data: { id: params.id } });
		const application = resume.applicationId
			? await getApplicationDetail({ data: { id: resume.applicationId } })
					.then((d) => d.application)
					.catch(() => null)
			: null;
		return { resume, application };
	},
	head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.resume.name ?? "Resume"}, Jobtrail` }] }),
	errorComponent: () => (
		<main className="mx-auto max-w-md px-4 py-24 text-center">
			<p className="font-semibold">This resume was deleted, or the link is wrong.</p>
			<Link to="/resumes" className="btn-primary mt-6">
				Back to resumes
			</Link>
		</main>
	),
	component: ResumeEditor,
});

type SaveState = "saved" | "dirty" | "saving" | "error";

// Markdown on the left, the printed page on the right. Saves as you type.
function ResumeEditor() {
	const { resume, application } = Route.useLoaderData();
	const router = useRouter();
	const navigate = useNavigate();
	const toast = useToast();
	const [name, setName] = useState(resume.name);
	const [content, setContent] = useState(resume.content);
	const [state, setState] = useState<SaveState>("saved");
	const [tab, setTab] = useState<"write" | "preview">("write");
	const saved = useRef({ name: resume.name, content: resume.content });
	const area = useRef<HTMLTextAreaElement>(null);
	const [paper, setPaper] = useState<Paper>("letter");
	useEffect(() => {
		const saved = readPref("paper");
		if (saved === "letter" || saved === "a4") setPaper(saved);
		// Letter in the US and Canada, A4 almost everywhere else.
		else if (!/-(US|CA|MX|PH)$/i.test(navigator.language)) setPaper("a4");
	}, []);
	const choosePaper = (next: Paper) => {
		setPaper(next);
		writePref("paper", next);
	};

	// Applies a comment toggle as a typed edit, so Ctrl/⌘+Z undoes it.
	function toggle(change: (text: string, start: number, end: number) => Edit) {
		const el = area.current;
		if (!el) return;
		const before = el.value;
		const edit = change(before, el.selectionStart, el.selectionEnd);
		let head = 0;
		while (head < before.length && head < edit.text.length && before[head] === edit.text[head]) head++;
		let tail = 0;
		while (
			tail < before.length - head &&
			tail < edit.text.length - head &&
			before[before.length - 1 - tail] === edit.text[edit.text.length - 1 - tail]
		)
			tail++;
		el.focus();
		el.setSelectionRange(head, before.length - tail);
		const typed = document.execCommand("insertText", false, edit.text.slice(head, edit.text.length - tail));
		if (!typed || el.value !== edit.text) setContent(edit.text);
		requestAnimationFrame(() => el.setSelectionRange(edit.start, edit.end));
	}

	useEffect(() => {
		if (name === saved.current.name && content === saved.current.content) return;
		setState("dirty");
		const timer = setTimeout(async () => {
			if (!name.trim()) return;
			setState("saving");
			try {
				await writeResume({ data: { id: resume.id, name: name.trim(), content, applicationId: resume.applicationId } });
				saved.current = { name, content };
				setState("saved");
			} catch (error) {
				setState("error");
				toast(errorMessage(error), { tone: "error" });
			}
		}, 700);
		return () => clearTimeout(timer);
	}, [name, content, resume.id, resume.applicationId, toast]);

	// Warn before leaving with an unsaved edit.
	useEffect(() => {
		if (state === "saved") return;
		const warn = (e: BeforeUnloadEvent) => e.preventDefault();
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [state]);

	const html = useMemo(() => renderMarkdown(content), [content]);
	const comments = useMemo(() => commentStats(content), [content]);
	const mod = isMac() ? "⌘" : "Ctrl";

	return (
		<main className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col px-4 py-4 sm:px-6">
			<div className="no-print flex flex-wrap items-center gap-2">
				<Link
					to={application ? "/" : "/resumes"}
					search={application ? { id: application.id } : undefined}
					className="rounded p-2 text-muted hover:bg-hover hover:text-ink"
					aria-label={application ? "Back to the application" : "Back to resumes"}
				>
					<Icon name="back" />
				</Link>
				{/* On phones the title gets the first row and the actions wrap below it. */}
				<div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-0">
					<input
						aria-label="Resume name"
						value={name}
						onChange={(e) => setName(e.target.value)}
						className="-mx-1.5 w-full rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-lg font-bold outline-none hover:border-rule focus:border-applied"
					/>
					<p className="text-xs text-muted">
						{application ? (
							<>
								For{" "}
								<Link to="/" search={{ id: application.id }} className="underline underline-offset-2">
									{application.title} at {application.company}
								</Link>
								{resume.source === "ai" && " · drafted by AI, so check every line"}
							</>
						) : (
							"Base resume"
						)}{" "}
						· <SaveLabel state={state} updatedAt={resume.updatedAt} />
					</p>
				</div>
				<CopyButton value={content} label="Copy Markdown" />
				<button type="button" className="btn-quiet" onClick={() => window.print()}>
					<Icon name="printer" /> Save as PDF
				</button>
				<button
					type="button"
					className="rounded p-2 text-muted hover:bg-hover hover:text-danger"
					aria-label="Delete resume"
					onClick={async () => {
						if (!confirm(`Delete "${name}"? This can't be undone.`)) return;
						await removeResume({ data: { id: resume.id } });
						toast(`Deleted ${name}`);
						await router.invalidate();
						await navigate(application ? { to: "/", search: { id: application.id } } : { to: "/resumes" });
					}}
				>
					<Icon name="trash" />
				</button>
			</div>

			<div
				className="no-print mt-3 flex rounded-md border border-rule bg-surface p-0.5 text-sm lg:hidden"
				role="tablist"
			>
				{(["write", "preview"] as const).map((t) => (
					<button
						key={t}
						type="button"
						role="tab"
						aria-selected={tab === t}
						onClick={() => setTab(t)}
						className={`flex-1 rounded px-3 py-1.5 capitalize ${tab === t ? "bg-hover font-semibold" : "text-muted"}`}
					>
						{t}
					</button>
				))}
			</div>

			{/* On wide screens the editor fills the window and each side scrolls on its own. */}
			<div className="mt-3 grid flex-1 gap-4 lg:h-[calc(100dvh-9.5rem)] lg:min-h-[28rem] lg:flex-none lg:grid-cols-2">
				<label className={`no-print min-h-0 flex-col ${tab === "write" ? "flex" : "hidden"} lg:flex`}>
					<span className="sr-only">Resume in Markdown</span>
					<textarea
						value={content}
						ref={area}
						onChange={(e) => setContent(e.target.value)}
						onKeyDown={(e) => {
							if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
							if (e.code !== "Slash" && e.key !== "/") return;
							e.preventDefault();
							toggle(e.shiftKey ? toggleBlockComment : toggleLineComment);
						}}
						spellCheck
						className="field min-h-[60vh] flex-1 resize-none lg:min-h-0 font-mono !text-[13px] leading-relaxed"
					/>
					<div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
						<span>
							Markdown: <code># Name</code>, <code>## Section</code>, <code>- bullet</code>, <code>**bold**</code>. Each
							new line stays a new line.
						</span>
						<span className="flex items-center gap-1">
							{/* onMouseDown keeps the text selection the buttons act on. */}
							<button
								type="button"
								className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-ink"
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => toggle(toggleLineComment)}
								title="Comment out the selected lines, or bring them back"
							>
								Comment lines{" "}
								<kbd className="kbd" suppressHydrationWarning>
									{mod}
								</kbd>
								<kbd className="kbd">/</kbd>
							</button>
							<button
								type="button"
								className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-ink"
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => toggle(toggleBlockComment)}
								title="Wrap the selected lines in one comment, or remove the comment the cursor is in"
							>
								Comment block{" "}
								<kbd className="kbd" suppressHydrationWarning>
									{mod}
								</kbd>
								<kbd className="kbd">Shift</kbd>
								<kbd className="kbd">/</kbd>
							</button>
						</span>
						{comments.unclosed ? (
							<span role="status" className="w-full text-danger">
								A comment starts with <code>&lt;!--</code> but never ends with <code>--&gt;</code>, so everything after
								it is hidden.
							</span>
						) : comments.count > 0 ? (
							<span role="status" className="w-full">
								{comments.count === 1 ? "1 comment is" : `${comments.count} comments are`} hidden from the preview, the
								PDF and AI tailoring.
							</span>
						) : null}
					</div>
				</label>
				<div
					className={`min-w-0 ${tab === "preview" ? "block" : "hidden"} lg:block lg:min-h-0 lg:overflow-y-auto lg:px-1 lg:pb-2`}
				>
					<ResumePages html={html} paper={paper} onPaper={choosePaper} />
				</div>
			</div>
			{/* What actually prints, kept outside the tabs so it never inherits their hidden state. The
			    browser splits it with the same rules as the preview. */}
			<style>{`@media print { @page { size: ${paperSizes[paper].css}; } }`}</style>
			<div
				className="print-area prose-resume hidden text-black print:block"
				// biome-ignore lint/security/noDangerouslySetInnerHtml: renderMarkdown escapes HTML and filters links
				dangerouslySetInnerHTML={{ __html: html }}
			/>
		</main>
	);
}

function SaveLabel({ state, updatedAt }: { state: SaveState; updatedAt: string }) {
	const text = {
		saved: `Saved · edited ${formatDay(updatedAt)}`,
		dirty: "Editing…",
		saving: "Saving…",
		error: "Not saved. Check your connection.",
	}[state];
	return (
		<span aria-live="polite" className={state === "error" ? "text-danger" : ""}>
			{text}
		</span>
	);
}
