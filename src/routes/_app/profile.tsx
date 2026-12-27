import { createFileRoute, useBlocker, useRouter } from "@tanstack/react-router";
import { type FormEvent, useRef, useState } from "react";
import { errorMessage, Icon, useHotkey, useToast } from "#/components/ui";
import { getMyProfile, writeProfile } from "#/fns/tracker";
import type { Profile } from "#/lib/domain";

export const Route = createFileRoute("/_app/profile")({
	loader: () => getMyProfile(),
	head: () => ({ meta: [{ title: "Profile, Jobtrail" }] }),
	component: ProfilePage,
});

type TextKey = Exclude<keyof Profile, "answers" | "requiresSponsorship" | "willingToRelocate">;

const groups: {
	title: string;
	hint?: string;
	fields: { key: TextKey; label: string; type?: string; autoComplete?: string; placeholder?: string }[];
}[] = [
	{
		title: "Contact",
		fields: [
			{ key: "firstName", label: "First name", autoComplete: "given-name" },
			{ key: "lastName", label: "Last name", autoComplete: "family-name" },
			{ key: "preferredName", label: "Preferred name", autoComplete: "nickname" },
			{ key: "pronouns", label: "Pronouns", placeholder: "Optional" },
			{ key: "email", label: "Email", type: "email", autoComplete: "email" },
			{ key: "phone", label: "Phone", type: "tel", autoComplete: "tel" },
			{ key: "location", label: "Location", autoComplete: "address-level2", placeholder: "City, State" },
		],
	},
	{
		title: "Links",
		fields: [
			{ key: "linkedin", label: "LinkedIn", type: "url", placeholder: "https://linkedin.com/in/…" },
			{ key: "github", label: "GitHub", type: "url", placeholder: "https://github.com/…" },
			{ key: "website", label: "Website or portfolio", type: "url", placeholder: "https://…" },
		],
	},
	{
		title: "Work",
		hint: "The questions nearly every application asks.",
		fields: [
			{ key: "workAuthorization", label: "Work authorization", placeholder: "US citizen, green card, H-1B…" },
			{ key: "salaryExpectation", label: "Salary expectation", placeholder: "$150k" },
			{ key: "noticePeriod", label: "Notice period", placeholder: "2 weeks" },
		],
	},
];

function ProfilePage() {
	const initial = Route.useLoaderData();
	const router = useRouter();
	const toast = useToast();
	const formRef = useRef<HTMLFormElement>(null);
	const [profile, setProfile] = useState<Profile>(initial);
	const [saved, setSaved] = useState(JSON.stringify(initial));
	const [busy, setBusy] = useState(false);
	const dirty = JSON.stringify(profile) !== saved;

	useBlocker({
		shouldBlockFn: () => dirty && !confirm("Leave without saving your profile changes?"),
		enableBeforeUnload: () => dirty,
	});
	useHotkey("mod+s", () => formRef.current?.requestSubmit(), dirty);

	const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setProfile((p) => ({ ...p, [key]: value }));

	async function save(event: FormEvent) {
		event.preventDefault();
		setBusy(true);
		try {
			// Empty strings are dropped so the extension skips those fields.
			const clean = Object.fromEntries(
				Object.entries(profile).filter(([, v]) => v !== "" && v !== undefined),
			) as Profile;
			clean.answers = profile.answers.filter((a) => a.question.trim());
			const result = await writeProfile({ data: clean });
			setProfile(result);
			setSaved(JSON.stringify(result));
			await router.invalidate();
			toast("Profile saved");
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		} finally {
			setBusy(false);
		}
	}

	return (
		<main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
			<h1 className="text-2xl font-bold tracking-tight">Profile</h1>
			<p className="mt-1 max-w-xl text-sm text-muted">
				What you'd type into every application form. The Jobtrail browser extension and your AI agents read it to fill
				forms in for you. Only you and your API keys can see it.
			</p>

			<form ref={formRef} onSubmit={save} className="mt-8 space-y-8">
				{groups.map((group) => (
					<fieldset key={group.title} className="rounded-lg border border-rule bg-surface p-5">
						<legend className="-ml-1 px-1 text-sm font-bold">{group.title}</legend>
						{group.hint && <p className="-mt-1 mb-4 text-sm text-muted">{group.hint}</p>}
						<div className="grid gap-4 sm:grid-cols-2">
							{group.fields.map((f) => (
								<div key={f.key}>
									<label className="label" htmlFor={`p-${f.key}`}>
										{f.label}
									</label>
									<input
										id={`p-${f.key}`}
										type={f.type ?? "text"}
										autoComplete={f.autoComplete}
										placeholder={f.placeholder}
										value={profile[f.key] ?? ""}
										onChange={(e) => set(f.key, e.target.value)}
										className="field"
									/>
								</div>
							))}
						</div>
						{group.title === "Work" && (
							<div className="mt-5 grid gap-4 sm:grid-cols-2">
								<YesNo
									label="Will you need visa sponsorship?"
									value={profile.requiresSponsorship}
									onChange={(v) => set("requiresSponsorship", v)}
								/>
								<YesNo
									label="Willing to relocate?"
									value={profile.willingToRelocate}
									onChange={(v) => set("willingToRelocate", v)}
								/>
							</div>
						)}
					</fieldset>
				))}

				<fieldset className="rounded-lg border border-rule bg-surface p-5">
					<legend className="-ml-1 px-1 text-sm font-bold">Saved answers</legend>
					<p className="-mt-1 mb-4 text-sm text-muted">
						Answers to the free-text questions forms keep asking, like "Why do you want to work here?" or "How did you
						hear about us?"
					</p>
					<ol className="space-y-4">
						{profile.answers.map((answer, i) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: answers have no id and are edited in place
							<li key={i} className="rounded-md border border-rule p-3">
								<div className="flex items-start gap-2">
									<label className="sr-only" htmlFor={`q-${i}`}>
										Question {i + 1}
									</label>
									<input
										id={`q-${i}`}
										value={answer.question}
										placeholder="Question"
										onChange={(e) =>
											set(
												"answers",
												profile.answers.map((a, j) => (j === i ? { ...a, question: e.target.value } : a)),
											)
										}
										className="field font-medium"
									/>
									<button
										type="button"
										aria-label={`Remove question ${i + 1}`}
										onClick={() =>
											set(
												"answers",
												profile.answers.filter((_, j) => j !== i),
											)
										}
										className="rounded p-2 text-muted hover:bg-hover hover:text-danger"
									>
										<Icon name="trash" />
									</button>
								</div>
								<label className="sr-only" htmlFor={`a-${i}`}>
									Answer {i + 1}
								</label>
								<textarea
									id={`a-${i}`}
									value={answer.answer}
									rows={3}
									placeholder="Your answer"
									onChange={(e) =>
										set(
											"answers",
											profile.answers.map((a, j) => (j === i ? { ...a, answer: e.target.value } : a)),
										)
									}
									className="field mt-2 resize-y"
								/>
							</li>
						))}
					</ol>
					<button
						type="button"
						className="btn-quiet mt-3"
						onClick={() => set("answers", [...profile.answers, { question: "", answer: "" }])}
					>
						<Icon name="plus" /> Add an answer
					</button>
				</fieldset>

				{/* Stays in view while there's something to save. */}
				<div
					className={`sticky bottom-20 flex items-center gap-3 sm:bottom-4 rounded-lg border px-4 py-3 transition-colors ${
						dirty ? "border-ink bg-surface shadow-lg" : "border-transparent"
					}`}
				>
					<span className="mr-auto text-sm text-muted">{dirty ? "You have unsaved changes" : "All changes saved"}</span>
					{dirty && (
						<button type="button" className="btn-quiet" onClick={() => setProfile(JSON.parse(saved))}>
							Discard
						</button>
					)}
					<button type="submit" className="btn-primary" disabled={!dirty || busy}>
						{busy ? "Saving…" : "Save profile"}
					</button>
				</div>
			</form>
		</main>
	);
}

function YesNo({
	label,
	value,
	onChange,
}: {
	label: string;
	value?: boolean;
	onChange: (v: boolean | undefined) => void;
}) {
	const options = [
		{ v: true, text: "Yes" },
		{ v: false, text: "No" },
		{ v: undefined, text: "Ask me" },
	];
	return (
		<fieldset>
			<legend className="label">{label}</legend>
			<div className="flex rounded-md border border-rule p-0.5">
				{options.map((o) => (
					<label
						key={o.text}
						className={`flex-1 cursor-pointer rounded px-2 py-1.5 text-center text-sm has-focus-visible:outline-2 has-focus-visible:outline-applied ${
							value === o.v ? "bg-hover font-semibold" : "text-muted"
						}`}
					>
						<input type="radio" className="sr-only" checked={value === o.v} onChange={() => onChange(o.v)} />
						{o.text}
					</label>
				))}
			</div>
		</fieldset>
	);
}
