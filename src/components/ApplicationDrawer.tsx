import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import {
	editApplication,
	type getApplicationDetail,
	getResumeDetail,
	removeApplication,
	removeDocument,
	setStageDate,
	tailorForApplication,
	uploadFile,
	writeResume,
} from "#/fns/tracker";
import type { ApplicationPatch } from "#/lib/domain";
import {
	type DocumentKind,
	documentKindLabels,
	endStages,
	type Priority,
	priorities,
	priorityLabels,
	progressStages,
	type Stage,
	stageLabels,
	today,
} from "#/lib/domain";
import { StageSelect } from "./Board";
import { stageColor } from "./RouteLine";
import { errorMessage, formatBytes, formatDay, Icon, Modal, relativeTime, useToast } from "./ui";

type Detail = NonNullable<Awaited<ReturnType<typeof getApplicationDetail>>>;

export function ApplicationDrawer({
	detail,
	aiEnabled,
	onClose,
}: {
	detail: Detail | null;
	aiEnabled: boolean;
	onClose: () => void;
}) {
	return (
		<Modal
			label={detail ? `${detail.application.title} at ${detail.application.company}` : "Application"}
			variant="drawer"
			onClose={onClose}
		>
			{detail ? (
				<DrawerBody detail={detail} aiEnabled={aiEnabled} onClose={onClose} />
			) : (
				<div className="p-6">
					<button type="button" onClick={onClose} className="btn-quiet">
						<Icon name="back" /> Back to the board
					</button>
					<p className="mt-10 text-center text-muted">This application was deleted, or the link is wrong.</p>
				</div>
			)}
		</Modal>
	);
}

function useSaver(id: string) {
	const router = useRouter();
	const toast = useToast();
	const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
	async function save(patch: ApplicationPatch, date?: string) {
		setState("saving");
		try {
			await editApplication({ data: { id, patch, date } });
			await router.invalidate();
			setState("saved");
			setTimeout(() => setState((s) => (s === "saved" ? "idle" : s)), 1500);
		} catch (error) {
			setState("idle");
			toast(errorMessage(error), { tone: "error" });
			throw error;
		}
	}
	return { save, state };
}

function DrawerBody({ detail, aiEnabled, onClose }: { detail: Detail; aiEnabled: boolean; onClose: () => void }) {
	const { application: a } = detail;
	const router = useRouter();
	const toast = useToast();
	const { save, state } = useSaver(a.id);

	async function moveTo(status: Stage) {
		const previous = a.status;
		const hadDate = Boolean(a.stageDates[status]);
		await save({ status }, today());
		toast(`Moved to ${stageLabels[status]}`, {
			action: {
				label: "Undo",
				run: async () => {
					await editApplication({ data: { id: a.id, patch: { status: previous } } });
					if (!hadDate) await setStageDate({ data: { id: a.id, stage: status, date: null } });
					await router.invalidate();
				},
			},
		});
	}

	async function archive(archived: boolean) {
		await save({ archived });
		onClose();
		toast(archived ? `Archived ${a.company}` : `Restored ${a.company}`, {
			action: {
				label: "Undo",
				run: async () => {
					await editApplication({ data: { id: a.id, patch: { archived: !archived } } });
					await router.invalidate();
				},
			},
		});
	}

	return (
		<div className="flex h-full flex-col">
			<header className="flex items-center gap-2 border-b border-rule px-4 py-2.5 sm:px-6">
				<button
					type="button"
					onClick={onClose}
					className="-ml-2 rounded p-2 text-muted hover:bg-hover hover:text-ink"
					aria-label="Close"
				>
					<Icon name="x" className="size-5" />
				</button>
				<SaveState state={state} />
				<div className="ml-auto flex items-center gap-1">
					<button
						type="button"
						aria-pressed={a.favorite}
						onClick={() => save({ favorite: !a.favorite })}
						className={`rounded p-2 hover:bg-hover ${a.favorite ? "text-ghosted" : "text-muted"}`}
						title={a.favorite ? "Unstar" : "Star: keeps it at the top of its column"}
					>
						<Icon name="star" className="size-5" />
						<span className="sr-only">{a.favorite ? "Unstar" : "Star"}</span>
					</button>
					{a.url && (
						<a href={a.url} target="_blank" rel="noopener noreferrer" className="btn-quiet">
							Posting <Icon name="external" className="size-3.5" />
						</a>
					)}
				</div>
			</header>

			<div className="flex-1 overflow-y-auto px-4 pb-10 sm:px-6">
				<div className="pt-5">
					<InlineText
						label="Company"
						value={a.company}
						onSave={(company) => save({ company })}
						className="text-sm font-semibold text-muted"
					/>
					<InlineText
						label="Role"
						value={a.title}
						onSave={(title) => save({ title })}
						className="text-2xl leading-tight font-bold tracking-tight"
					/>
				</div>

				<div className="mt-4 flex flex-wrap items-center gap-3">
					<StageSelect value={a.status} onChange={moveTo} id="drawer-stage" />
					<label className="flex items-center gap-1.5 text-sm">
						<span className="text-muted">Priority</span>
						<select
							value={a.priority ?? ""}
							onChange={(e) => save({ priority: (e.target.value || null) as Priority | null })}
							className="rounded-md border border-rule bg-surface px-2 py-1 text-sm"
						>
							<option value="">None</option>
							{priorities.map((p) => (
								<option key={p} value={p}>
									{priorityLabels[p]}
								</option>
							))}
						</select>
					</label>
					{a.source !== "manual" && (
						<span className="rounded-full bg-hover px-2 py-0.5 text-xs text-muted">
							Added by {a.source === "agent" ? "an agent" : a.source === "extension" ? "the extension" : "the API"}
						</span>
					)}
					{a.archived && <span className="rounded-full bg-hover px-2 py-0.5 text-xs text-muted">Archived</span>}
				</div>

				<Timeline application={a} />
				<AgentActivity entries={detail.activity} />

				<Section title="Details">
					<dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
						<Field
							label="Location"
							value={a.location}
							placeholder="Remote, city…"
							onSave={(location) => save({ location })}
						/>
						<Field label="Salary" value={a.salary} placeholder="Range or rate" onSave={(salary) => save({ salary })} />
						<Field
							label="Type"
							value={a.jobType}
							placeholder="Full-time, contract…"
							onSave={(jobType) => save({ jobType })}
						/>
						<Field
							label="Posting link"
							value={a.url}
							placeholder="https://…"
							type="url"
							onSave={(url) => save({ url })}
						/>
					</dl>
				</Section>

				<Section title="Notes">
					<AutoTextarea
						label="Notes"
						value={a.notes}
						placeholder="Who you talked to, what's next, how it felt…"
						onSave={(notes) => save({ notes })}
						rows={4}
					/>
				</Section>

				<AppliedWith detail={detail} aiEnabled={aiEnabled} />

				<Section title="Job description">
					<AutoTextarea
						label="Job description"
						value={a.description ?? ""}
						placeholder="Paste the posting so you still have it when it comes down. AI tailoring works from it."
						onSave={(description) => save({ description })}
						rows={a.description ? 12 : 3}
						mono
					/>
				</Section>

				<Danger application={a} onArchive={archive} onClose={onClose} />
			</div>
		</div>
	);
}

function SaveState({ state }: { state: "idle" | "saving" | "saved" }) {
	return (
		<span className="text-xs text-muted" aria-live="polite">
			{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}
		</span>
	);
}

// What agents, scripts and the extension changed here, newest first.
function AgentActivity({ entries }: { entries: Detail["activity"] }) {
	const [all, setAll] = useState(false);
	if (!entries.length) return null;
	const shown = all ? entries : entries.slice(0, 3);
	return (
		<Section
			title="Changed by agents"
			action={
				entries.length > 3 && (
					<button
						type="button"
						className="text-xs text-muted underline underline-offset-2"
						onClick={() => setAll(!all)}
					>
						{all ? "Show less" : `Show all ${entries.length}`}
					</button>
				)
			}
		>
			<ul className="space-y-2">
				{shown.map((entry) => (
					<li key={entry.id} className="flex gap-2.5 text-sm">
						<Icon name="bot" className="mt-0.5 size-4 shrink-0 text-muted" />
						<p className="min-w-0">
							<span className="font-semibold">{entry.actor ?? sourceName[entry.source]}</span>{" "}
							<span className="text-muted">{relativeTime(entry.createdAt)}</span>
							<span className="block text-muted">{entry.summary}</span>
						</p>
					</li>
				))}
			</ul>
		</Section>
	);
}

export const sourceName = {
	agent: "An agent",
	extension: "Browser extension",
	api: "A script",
	manual: "You",
} as const;

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
	return (
		<section className="mt-7">
			<div className="mb-2 flex items-center gap-2">
				<h3 className="text-xs font-semibold tracking-wide text-muted uppercase">{title}</h3>
				<div className="ml-auto">{action}</div>
			</div>
			{children}
		</section>
	);
}

// Text that reads as a heading until you click it; Enter or leaving saves,
// Escape puts it back.
function InlineText({
	label,
	value,
	onSave,
	className,
}: {
	label: string;
	value: string;
	onSave: (value: string) => Promise<void>;
	className: string;
}) {
	const [draft, setDraft] = useState(value);
	const [prev, setPrev] = useState(value);
	if (prev !== value) {
		setPrev(value);
		setDraft(value);
	}
	return (
		<input
			aria-label={label}
			value={draft}
			onChange={(e) => setDraft(e.target.value)}
			onBlur={() => {
				const next = draft.trim();
				if (!next) setDraft(value);
				else if (next !== value) onSave(next).catch(() => setDraft(value));
			}}
			onKeyDown={(e) => {
				if (e.key === "Enter") e.currentTarget.blur();
				if (e.key === "Escape") {
					e.stopPropagation();
					e.preventDefault();
					setDraft(value);
					requestAnimationFrame(() => e.currentTarget?.blur());
				}
			}}
			className={`-mx-1.5 block w-[calc(100%+0.75rem)] rounded-md border border-transparent bg-transparent px-1.5 py-0.5 outline-none hover:border-rule focus:border-applied focus:bg-surface ${className}`}
		/>
	);
}

function Field({
	label,
	value,
	placeholder,
	type = "text",
	onSave,
}: {
	label: string;
	value: string | null;
	placeholder: string;
	type?: string;
	onSave: (value: string | null) => Promise<void>;
}) {
	const [draft, setDraft] = useState(value ?? "");
	const [prev, setPrev] = useState(value);
	if (prev !== value) {
		setPrev(value);
		setDraft(value ?? "");
	}
	const id = `field-${label.toLowerCase().replace(/\W+/g, "-")}`;
	return (
		<div className="flex items-center gap-3 py-1">
			<dt className="w-24 shrink-0">
				<label htmlFor={id} className="text-sm text-muted">
					{label}
				</label>
			</dt>
			<dd className="min-w-0 flex-1">
				<input
					id={id}
					type={type}
					value={draft}
					placeholder={placeholder}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={() => {
						const next = draft.trim() || null;
						if (next !== value) onSave(next).catch(() => setDraft(value ?? ""));
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") e.currentTarget.blur();
					}}
					className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-sm outline-none placeholder:text-muted/60 hover:border-rule focus:border-applied focus:bg-surface"
				/>
			</dd>
		</div>
	);
}

function AutoTextarea({
	label,
	value,
	placeholder,
	onSave,
	rows,
	mono,
}: {
	label: string;
	value: string;
	placeholder: string;
	onSave: (value: string) => Promise<void>;
	rows: number;
	mono?: boolean;
}) {
	const [draft, setDraft] = useState(value);
	const [prev, setPrev] = useState(value);
	if (prev !== value) {
		setPrev(value);
		setDraft(value);
	}
	return (
		<textarea
			aria-label={label}
			value={draft}
			placeholder={placeholder}
			rows={rows}
			onChange={(e) => setDraft(e.target.value)}
			onBlur={() => {
				if (draft !== value) onSave(draft).catch(() => {});
			}}
			className={`field resize-y leading-relaxed ${mono ? "text-[13px]" : ""}`}
		/>
	);
}

// The route as a vertical line: each stage reached, and when. Dates can be
// corrected, since people often log an application after the fact.
function Timeline({ application: a }: { application: Detail["application"] }) {
	const router = useRouter();
	const toast = useToast();
	const ended = (endStages as readonly Stage[]).includes(a.status);
	const shown: Stage[] = [
		...progressStages.filter((s) => a.stageDates[s] || s === a.status),
		...(ended ? [a.status] : []),
	];
	const nextStage = !ended
		? progressStages[progressStages.indexOf(a.status as (typeof progressStages)[number]) + 1]
		: undefined;

	async function setDate(stage: Stage, date: string | null) {
		try {
			await setStageDate({ data: { id: a.id, stage, date } });
			await router.invalidate();
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		}
	}

	return (
		<ol className="mt-5 rounded-lg border border-rule px-4 py-3" aria-label="Timeline">
			{shown.map((stage, i) => {
				const current = stage === a.status;
				return (
					<li key={stage} className="relative flex items-center gap-3 py-1.5">
						{i < shown.length - 1 && (
							<span
								className="absolute top-1/2 left-[5px] h-full w-[2.5px]"
								style={{ background: stageColor(shown[i + 1] ?? stage) }}
								aria-hidden="true"
							/>
						)}
						<span
							className="relative size-3 shrink-0 rounded-full border-[2.5px]"
							style={{
								borderColor: stageColor(stage),
								background: current ? stageColor(stage) : "var(--color-surface)",
							}}
							aria-hidden="true"
						/>
						<span className={`text-sm ${current ? "font-semibold" : ""}`}>{stageLabels[stage]}</span>
						<label className="ml-auto">
							<span className="sr-only">Date for {stageLabels[stage]}</span>
							<input
								type="date"
								value={a.stageDates[stage] ?? ""}
								max={today()}
								onChange={(e) => e.target.value && setDate(stage, e.target.value)}
								className="tabular rounded border border-transparent bg-transparent px-1 text-sm text-muted hover:border-rule focus:border-applied"
							/>
						</label>
					</li>
				);
			})}
			{nextStage && (
				<li className="relative flex items-center gap-3 py-1.5 text-muted">
					<span className="size-3 shrink-0 rounded-full border-[2.5px] border-dashed border-rule" aria-hidden="true" />
					<span className="text-sm">Next: {stageLabels[nextStage]}</span>
				</li>
			)}
		</ol>
	);
}

// What was sent: uploaded files and resumes kept in Jobtrail.
function AppliedWith({ detail, aiEnabled }: { detail: Detail; aiEnabled: boolean }) {
	const { application: a, documents, resumes, baseResumes } = detail;
	const router = useRouter();
	const navigate = useNavigate();
	const toast = useToast();
	const fileRef = useRef<HTMLInputElement>(null);
	const [kind, setKind] = useState<DocumentKind>("resume");
	const [busy, setBusy] = useState<string | null>(null);
	const [dragOver, setDragOver] = useState(false);
	const [base, setBase] = useState(baseResumes[0]?.id ?? "");

	async function upload(files: FileList | File[]) {
		for (const file of Array.from(files)) {
			setBusy(`Uploading ${file.name}…`);
			const form = new FormData();
			form.set("file", file);
			form.set("applicationId", a.id);
			form.set("kind", kind);
			try {
				await uploadFile({ data: form });
				toast(`Attached ${file.name}`);
			} catch (error) {
				toast(errorMessage(error), { tone: "error" });
			}
		}
		setBusy(null);
		await router.invalidate();
	}

	async function attachCopy() {
		if (!base) return;
		setBusy("Attaching…");
		try {
			const source = await getResumeDetail({ data: { id: base } });
			const copy = await writeResume({
				data: {
					name: `${source.name}, for ${a.company}`,
					content: source.content,
					applicationId: a.id,
					source: "editor",
				},
			});
			await router.invalidate();
			toast("Attached a copy you can edit for this role", {
				action: { label: "Edit", run: () => navigate({ to: "/resumes/$id", params: { id: copy.id } }) },
			});
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		} finally {
			setBusy(null);
		}
	}

	async function tailor() {
		if (!base) return;
		setBusy("Tailoring with AI… this can take a minute");
		try {
			const result = await tailorForApplication({ data: { applicationId: a.id, resumeId: base } });
			if (!result.ok) {
				toast(result.message, { tone: "error" });
				return;
			}
			await router.invalidate();
			toast("Tailored resume ready. Review it before you send it.", {
				action: { label: "Review", run: () => navigate({ to: "/resumes/$id", params: { id: result.resume.id } }) },
			});
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		} finally {
			setBusy(null);
		}
	}

	const empty = documents.length === 0 && resumes.length === 0;

	return (
		<Section title="Applied with">
			{/* biome-ignore lint/a11y/noStaticElementInteractions: dropping files is a shortcut for the Upload button */}
			<div
				onDragOver={(e) => {
					if (e.dataTransfer.types.includes("Files")) {
						e.preventDefault();
						setDragOver(true);
					}
				}}
				onDragLeave={() => setDragOver(false)}
				onDrop={(e) => {
					e.preventDefault();
					setDragOver(false);
					if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
				}}
				className={`rounded-lg border transition-colors ${dragOver ? "border-applied bg-applied/5" : "border-rule"}`}
			>
				{!empty && (
					<ul className="divide-y divide-rule">
						{documents.map((d) => (
							<li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
								<Icon name="file" className="size-5 text-muted" />
								<div className="min-w-0 flex-1">
									<a
										href={`/files/${d.id}${d.contentType === "application/pdf" ? "?view" : ""}`}
										target="_blank"
										rel="noopener"
										className="block truncate text-sm font-medium hover:underline"
									>
										{d.filename}
									</a>
									<p className="text-xs text-muted">
										{documentKindLabels[d.kind]} · {formatBytes(d.size)} · {formatDay(d.createdAt)}
									</p>
								</div>
								<a
									href={`/files/${d.id}`}
									className="rounded p-1.5 text-muted hover:bg-hover hover:text-ink"
									aria-label={`Download ${d.filename}`}
								>
									<Icon name="download" />
								</a>
								<DeleteButton
									label={`Remove ${d.filename}`}
									onConfirm={async () => {
										await removeDocument({ data: { id: d.id } });
										await router.invalidate();
										toast(`Removed ${d.filename}`);
									}}
								/>
							</li>
						))}
						{resumes.map((r) => (
							<li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
								<Icon name={r.source === "ai" ? "sparkle" : "pen"} className="size-5 text-muted" />
								<div className="min-w-0 flex-1">
									<Link
										to="/resumes/$id"
										params={{ id: r.id }}
										className="block truncate text-sm font-medium hover:underline"
									>
										{r.name}
									</Link>
									<p className="text-xs text-muted">
										{r.source === "ai" ? "Tailored by AI" : r.source === "agent" ? "From your agent" : "Resume"} ·
										edited {formatDay(r.updatedAt)}
									</p>
								</div>
								<Link to="/resumes/$id" params={{ id: r.id }} className="btn-quiet !py-1 text-xs">
									Open
								</Link>
							</li>
						))}
					</ul>
				)}

				<div className={`space-y-3 p-3 ${empty ? "" : "border-t border-rule"}`}>
					{busy ? (
						<p className="py-2 text-center text-sm text-muted" role="status">
							{busy}
						</p>
					) : (
						<>
							<div className="flex flex-wrap items-center gap-2">
								<input
									ref={fileRef}
									type="file"
									multiple
									hidden
									accept=".pdf,.doc,.docx,.txt,.md,.png,.jpg,.jpeg,.webp"
									onChange={(e) => {
										if (e.target.files?.length) upload(e.target.files);
										e.target.value = "";
									}}
								/>
								<button type="button" className="btn-quiet" onClick={() => fileRef.current?.click()}>
									<Icon name="upload" /> Upload
								</button>
								<label className="text-sm text-muted">
									<span className="sr-only">File type</span>
									<select
										value={kind}
										onChange={(e) => setKind(e.target.value as DocumentKind)}
										className="field !w-auto !py-1.5"
									>
										{Object.entries(documentKindLabels).map(([value, label]) => (
											<option key={value} value={value}>
												as {label.toLowerCase()}
											</option>
										))}
									</select>
								</label>
								<span className="hidden text-xs text-muted sm:inline">or drop files here</span>
							</div>
							{baseResumes.length > 0 ? (
								<div className="flex flex-wrap items-center gap-2">
									<label className="min-w-0 flex-1 basis-40">
										<span className="sr-only">Base resume</span>
										<select value={base} onChange={(e) => setBase(e.target.value)} className="field !py-1.5">
											{baseResumes.map((r) => (
												<option key={r.id} value={r.id}>
													{r.name}
												</option>
											))}
										</select>
									</label>
									<button type="button" className="btn-quiet" onClick={attachCopy}>
										Use a copy
									</button>
									{aiEnabled && (
										<button
											type="button"
											className="btn-quiet"
											onClick={tailor}
											disabled={!a.description}
											title={a.description ? "Rewrite it for this posting" : "Add the job description first"}
										>
											<Icon name="sparkle" /> Tailor with AI
										</button>
									)}
								</div>
							) : (
								<p className="text-xs text-muted">
									<Link to="/resumes" className="font-medium text-ink underline underline-offset-2">
										Add a base resume
									</Link>{" "}
									to attach copies of it{aiEnabled ? " or tailor it with AI" : ""}.
								</p>
							)}
							{aiEnabled && baseResumes.length > 0 && !a.description && (
								<p className="text-xs text-muted">Paste the job description below to tailor with AI.</p>
							)}
						</>
					)}
				</div>
			</div>
		</Section>
	);
}

function DeleteButton({ label, onConfirm }: { label: string; onConfirm: () => Promise<void> }) {
	const [armed, setArmed] = useState(false);
	return armed ? (
		<button
			type="button"
			className="btn-danger !px-2 !py-1 text-xs"
			onBlur={() => setArmed(false)}
			// biome-ignore lint/a11y/noAutofocus: the confirm replaces the button that had focus
			autoFocus
			onClick={() => onConfirm().finally(() => setArmed(false))}
		>
			Remove
		</button>
	) : (
		<button
			type="button"
			onClick={() => setArmed(true)}
			className="rounded p-1.5 text-muted hover:bg-hover hover:text-danger"
			aria-label={label}
		>
			<Icon name="trash" />
		</button>
	);
}

function Danger({
	application: a,
	onArchive,
	onClose,
}: {
	application: Detail["application"];
	onArchive: (archived: boolean) => Promise<void>;
	onClose: () => void;
}) {
	const router = useRouter();
	const toast = useToast();
	const [confirm, setConfirm] = useState(false);
	return (
		<div className="mt-10 flex flex-wrap items-center gap-2 border-t border-rule pt-5">
			<button type="button" className="btn-quiet" onClick={() => onArchive(!a.archived)}>
				<Icon name="archive" /> {a.archived ? "Restore to the board" : "Archive"}
			</button>
			{confirm ? (
				<span className="flex flex-wrap items-center gap-2 text-sm">
					Delete it and its files for good?
					<button
						type="button"
						className="btn-danger"
						onClick={async () => {
							await removeApplication({ data: { id: a.id } });
							onClose();
							await router.invalidate();
							toast(`Deleted ${a.title} at ${a.company}`);
						}}
					>
						Delete
					</button>
					<button type="button" className="btn-quiet" onClick={() => setConfirm(false)}>
						Keep it
					</button>
				</span>
			) : (
				<button type="button" className="btn-quiet text-danger" onClick={() => setConfirm(true)}>
					<Icon name="trash" /> Delete
				</button>
			)}
			{!a.archived && (
				<p className="w-full text-xs text-muted">Archiving hides it from the board but keeps its history.</p>
			)}
		</div>
	);
}
