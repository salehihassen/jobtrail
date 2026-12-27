import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { errorMessage, formatBytes, formatDay, Icon, useToast } from "#/components/ui";
import { getResumes, removeDocument, uploadFile, writeResume } from "#/fns/tracker";

export const Route = createFileRoute("/_app/resumes/")({
	loader: () => getResumes(),
	head: () => ({ meta: [{ title: "Resumes, Jobtrail" }] }),
	component: Resumes,
});

const template = `# Your Name

City, State · you@example.com · linkedin.com/in/you · github.com/you

## Experience

### Job Title, Company
*Start – End*

- What you did, and the result, with a number if you have one.
- Another accomplishment.

## Skills

**Languages:** TypeScript, Python, SQL
**Tools:** Docker, Kubernetes, PostgreSQL
<!-- Comments like this stay out of the PDF. Ctrl/⌘+/ comments out the selected lines. -->

## Education

### Degree, School
*Year*
`;

function Resumes() {
	const { resumes, files } = Route.useLoaderData();
	const { viewer } = Route.useRouteContext();
	const navigate = useNavigate();
	const router = useRouter();
	const toast = useToast();
	const fileRef = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);

	const base = resumes.filter((r) => !r.applicationId);
	const tailored = resumes.filter((r) => r.applicationId);

	async function create(content: string, name: string) {
		setBusy(true);
		try {
			const resume = await writeResume({ data: { name, content } });
			await navigate({ to: "/resumes/$id", params: { id: resume.id } });
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
			setBusy(false);
		}
	}

	async function upload(list: FileList) {
		setBusy(true);
		for (const file of Array.from(list)) {
			// Markdown and text become editable resumes; anything else is kept as a file.
			if (/\.(md|markdown|txt)$/i.test(file.name)) {
				await writeResume({ data: { name: file.name.replace(/\.\w+$/, ""), content: await file.text() } }).catch((e) =>
					toast(errorMessage(e), { tone: "error" }),
				);
				continue;
			}
			const form = new FormData();
			form.set("file", file);
			form.set("kind", "resume");
			try {
				await uploadFile({ data: form });
				toast(`Uploaded ${file.name}`);
			} catch (error) {
				toast(errorMessage(error), { tone: "error" });
			}
		}
		await router.invalidate();
		setBusy(false);
	}

	return (
		<main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
			<div className="flex flex-wrap items-end gap-3">
				<div className="mr-auto">
					<h1 className="text-2xl font-bold tracking-tight">Resumes</h1>
					<p className="mt-1 max-w-xl text-sm text-muted">
						Keep a base resume here, then attach a copy to each application, tailored by hand, by your AI agent
						{viewer.aiEnabled ? " or by the built-in AI" : ""}.
					</p>
				</div>
				<input
					ref={fileRef}
					type="file"
					multiple
					hidden
					accept=".pdf,.doc,.docx,.md,.markdown,.txt"
					onChange={(e) => {
						if (e.target.files?.length) upload(e.target.files);
						e.target.value = "";
					}}
				/>
				<button type="button" className="btn-quiet" onClick={() => fileRef.current?.click()} disabled={busy}>
					<Icon name="upload" /> Upload
				</button>
				<button type="button" className="btn-primary" onClick={() => create(template, "Base resume")} disabled={busy}>
					<Icon name="pen" /> Write one
				</button>
			</div>

			{base.length === 0 && files.length === 0 ? (
				<div className="mt-8 grid gap-3 sm:grid-cols-3">
					<StartCard
						icon="pen"
						title="Write it here"
						body="Start from a simple Markdown template. It prints to a clean PDF."
						onClick={() => create(template, "Base resume")}
					/>
					<StartCard
						icon="upload"
						title="Upload your PDF or Word file"
						body="Keep the copy you already have. Markdown and text files become editable."
						onClick={() => fileRef.current?.click()}
					/>
					<StartCard
						icon="sparkle"
						title="Bring it from your agent"
						body="Coding agents can save resumes over MCP with an API key."
						to="/settings"
					/>
				</div>
			) : (
				<section className="mt-8">
					<h2 className="mb-3 text-xs font-semibold tracking-wide text-muted uppercase">Base resumes</h2>
					<ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
						{base.map((r) => (
							<li key={r.id}>
								<Link
									to="/resumes/$id"
									params={{ id: r.id }}
									className="block h-full rounded-lg border border-rule bg-surface p-4 hover:border-muted/60"
								>
									<p className="font-semibold">{r.name}</p>
									<p className="mt-1 line-clamp-3 text-xs leading-relaxed text-muted">{plain(r.preview)}</p>
									<p className="mt-3 text-xs text-muted">Edited {formatDay(r.updatedAt)}</p>
								</Link>
							</li>
						))}
						{files.map((f) => (
							<li key={f.id} className="flex flex-col rounded-lg border border-rule bg-surface p-4">
								<div className="flex items-start gap-2">
									<Icon name="file" className="mt-0.5 size-5 text-muted" />
									<a
										href={`/files/${f.id}${f.contentType === "application/pdf" ? "?view" : ""}`}
										target="_blank"
										rel="noopener"
										className="min-w-0 flex-1 truncate font-semibold hover:underline"
									>
										{f.filename}
									</a>
								</div>
								<p className="mt-1 text-xs text-muted">
									{formatBytes(f.size)} · uploaded {formatDay(f.createdAt)}
								</p>
								<div className="mt-auto flex gap-2 pt-3">
									<a href={`/files/${f.id}`} className="btn-quiet !py-1 text-xs">
										<Icon name="download" className="size-3.5" /> Download
									</a>
									<button
										type="button"
										className="btn-quiet !py-1 text-xs"
										onClick={async () => {
											if (!confirm(`Delete ${f.filename}?`)) return;
											await removeDocument({ data: { id: f.id } });
											await router.invalidate();
											toast(`Deleted ${f.filename}`);
										}}
									>
										<Icon name="trash" className="size-3.5" /> Delete
									</button>
								</div>
							</li>
						))}
					</ul>
				</section>
			)}

			<section className="mt-10">
				<h2 className="mb-3 text-xs font-semibold tracking-wide text-muted uppercase">Tailored for an application</h2>
				{tailored.length === 0 ? (
					<p className="rounded-lg border border-dashed border-rule px-4 py-8 text-center text-sm text-muted">
						Open an application and use <strong className="text-ink">Applied with</strong> to attach a copy of a base
						resume.
					</p>
				) : (
					<ul className="divide-y divide-rule overflow-hidden rounded-lg border border-rule bg-surface">
						{tailored.map((r) => (
							<li key={r.id}>
								<Link
									to="/resumes/$id"
									params={{ id: r.id }}
									className="flex items-center gap-3 px-4 py-3 hover:bg-hover/60"
								>
									<Icon name={r.source === "ai" ? "sparkle" : "pen"} className="size-4 text-muted" />
									<span className="min-w-0 flex-1">
										<span className="block truncate text-sm font-medium">{r.name}</span>
										<span className="block truncate text-xs text-muted">{r.applicationName}</span>
									</span>
									<span className="tabular text-xs text-muted">{formatDay(r.updatedAt)}</span>
								</Link>
							</li>
						))}
					</ul>
				)}
			</section>
		</main>
	);
}

// A glance at a resume's text, without its Markdown markers.
const plain = (markdown: string) =>
	markdown
		.replace(/^#+\s*/gm, "")
		.replace(/^\s*[-*+]\s+/gm, "· ")
		.replace(/[*_`]/g, "")
		.replace(/\s+/g, " ")
		.trim();

function StartCard({
	icon,
	title,
	body,
	onClick,
	to,
}: {
	icon: "pen" | "upload" | "sparkle";
	title: string;
	body: string;
	onClick?: () => void;
	to?: "/settings";
}) {
	const inner = (
		<>
			<Icon name={icon} className="size-5 text-applied" />
			<p className="mt-3 font-semibold">{title}</p>
			<p className="mt-1 text-sm text-muted">{body}</p>
		</>
	);
	const className = "block h-full rounded-lg border border-rule bg-surface p-5 text-left hover:border-muted/60";
	return to ? (
		<Link to={to} className={className}>
			{inner}
		</Link>
	) : (
		<button type="button" onClick={onClick} className={className}>
			{inner}
		</button>
	);
}
