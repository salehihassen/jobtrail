import { Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useRef, useState } from "react";
import { addApplication, getBoard } from "#/fns/tracker";
import { type Stage, stageLabels } from "#/lib/domain";
import { companyFromUrl } from "#/lib/job-url";
import { stageColor } from "./RouteLine";
import { errorMessage, Icon, isMac, Modal, useToast } from "./ui";

const quickStages: Stage[] = ["saved", "applied"];

export function AddApplication({ onClose }: { onClose: () => void }) {
	const router = useRouter();
	const toast = useToast();
	const urlRef = useRef<HTMLInputElement>(null);
	const formRef = useRef<HTMLFormElement>(null);
	const [company, setCompany] = useState("");
	const [companyTouched, setCompanyTouched] = useState(false);
	const [status, setStatus] = useState<Stage>("saved");
	const [more, setMore] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [duplicate, setDuplicate] = useState<{ id: string; label: string } | null>(null);

	async function checkUrl(value: string) {
		setDuplicate(null);
		if (!value.trim()) return;
		const guess = companyFromUrl(value);
		if (guess && !companyTouched) setCompany(guess);
		try {
			const { applications } = await getBoard({ data: { url: value.trim() } });
			const match = applications[0];
			if (match) setDuplicate({ id: match.id, label: `${match.title} at ${match.company}` });
		} catch {}
	}

	async function submit(event: FormEvent<HTMLFormElement>, another = false) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const field = (name: string) => String(form.get(name) ?? "").trim() || undefined;
		setBusy(true);
		setError(null);
		try {
			const created = await addApplication({
				data: {
					url: field("url") ?? null,
					company: company.trim(),
					title: field("title") ?? "",
					location: field("location"),
					salary: field("salary"),
					jobType: field("jobType"),
					description: field("description"),
					status,
				},
			});
			await router.invalidate();
			toast(`Added ${created.title} at ${created.company}`, {
				action: {
					label: "Open",
					run: () => router.navigate({ to: "/", search: (s) => ({ ...s, id: created.id, add: undefined }) }),
				},
			});
			if (another) {
				formRef.current?.reset();
				setCompany("");
				setCompanyTouched(false);
				setDuplicate(null);
				urlRef.current?.focus();
			} else onClose();
		} catch (e) {
			setError(errorMessage(e));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Modal label="Add an application" onClose={onClose} initialFocus={urlRef}>
			<form
				ref={formRef}
				onSubmit={(e) => submit(e)}
				onKeyDown={(e) => {
					// Cmd/Ctrl+Enter saves from anywhere, including the description.
					if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
						e.preventDefault();
						formRef.current?.requestSubmit();
					}
				}}
				className="flex max-h-[80vh] flex-col"
			>
				<header className="flex items-center justify-between border-b border-rule px-5 py-3.5">
					<h2 className="font-bold">Add an application</h2>
					<button type="button" onClick={onClose} aria-label="Close" className="text-muted hover:text-ink">
						<Icon name="x" className="size-5" />
					</button>
				</header>

				<div className="space-y-4 overflow-y-auto px-5 py-4">
					<div>
						<label className="label" htmlFor="add-url">
							Job posting link
						</label>
						<input
							ref={urlRef}
							id="add-url"
							name="url"
							type="url"
							inputMode="url"
							placeholder="Paste the link to the posting"
							className="field"
							onBlur={(e) => checkUrl(e.target.value)}
							onPaste={(e) => {
								const text = e.clipboardData.getData("text");
								setTimeout(() => checkUrl(text), 0);
							}}
						/>
						{duplicate ? (
							<p className="mt-1.5 text-xs text-ghosted">
								You're already tracking {duplicate.label}.{" "}
								<Link
									to="/"
									search={(s) => ({ ...s, add: undefined, id: duplicate.id })}
									className="font-semibold underline underline-offset-2"
								>
									Open it
								</Link>
							</p>
						) : (
							<p className="mt-1.5 text-xs text-muted">Optional. The company is filled in from common job boards.</p>
						)}
					</div>

					<div className="grid gap-4 sm:grid-cols-2">
						<div>
							<label className="label" htmlFor="add-company">
								Company
							</label>
							<input
								id="add-company"
								name="company"
								required
								value={company}
								onChange={(e) => {
									setCompany(e.target.value);
									setCompanyTouched(true);
								}}
								autoComplete="organization"
								className="field"
							/>
						</div>
						<div>
							<label className="label" htmlFor="add-title">
								Role
							</label>
							<input id="add-title" name="title" required placeholder="Software Engineer" className="field" />
						</div>
					</div>

					<fieldset>
						<legend className="label">Where it stands</legend>
						<div className="flex gap-2">
							{quickStages.map((s) => (
								<label
									key={s}
									className={`flex flex-1 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-applied ${
										status === s ? "border-ink bg-hover font-semibold" : "border-rule"
									}`}
								>
									<input
										type="radio"
										name="status"
										value={s}
										checked={status === s}
										onChange={() => setStatus(s)}
										className="sr-only"
									/>
									<span className="size-2.5 rounded-full" style={{ background: stageColor(s) }} aria-hidden="true" />
									{s === "saved" ? "Saved for later" : `${stageLabels[s]} today`}
								</label>
							))}
						</div>
					</fieldset>

					{more ? (
						<div className="space-y-4">
							<div className="grid gap-4 sm:grid-cols-3">
								<div>
									<label className="label" htmlFor="add-location">
										Location
									</label>
									<input id="add-location" name="location" placeholder="Remote" className="field" />
								</div>
								<div>
									<label className="label" htmlFor="add-salary">
										Salary
									</label>
									<input id="add-salary" name="salary" placeholder="$140k–170k" className="field" />
								</div>
								<div>
									<label className="label" htmlFor="add-type">
										Type
									</label>
									<input id="add-type" name="jobType" placeholder="Full-time" className="field" />
								</div>
							</div>
							<div>
								<label className="label" htmlFor="add-description">
									Job description
								</label>
								<textarea
									id="add-description"
									name="description"
									rows={5}
									placeholder="Paste the posting. AI tailoring and your agents work from it."
									className="field resize-y"
								/>
							</div>
						</div>
					) : (
						<button
							type="button"
							onClick={() => setMore(true)}
							className="inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-ink"
						>
							<Icon name="plus" className="size-3.5" />
							Location, salary and description
						</button>
					)}

					{error && (
						<p role="alert" className="text-sm text-danger">
							{error}
						</p>
					)}
				</div>

				<footer className="flex flex-wrap items-center gap-2 border-t border-rule px-5 py-3">
					<span className="mr-auto hidden text-xs text-muted sm:block">
						<kbd className="kbd" suppressHydrationWarning>
							{isMac() ? "⌘" : "Ctrl"}
						</kbd>{" "}
						<kbd className="kbd">Enter</kbd> to save
					</span>
					<button
						type="button"
						className="btn-quiet"
						disabled={busy}
						onClick={() => {
							const form = formRef.current;
							if (form?.reportValidity()) {
								submit({ preventDefault() {}, currentTarget: form } as unknown as FormEvent<HTMLFormElement>, true);
							}
						}}
					>
						Save and add another
					</button>
					<button type="submit" className="btn-primary" disabled={busy}>
						{busy ? "Saving…" : "Add application"}
					</button>
				</footer>
			</form>
		</Modal>
	);
}
