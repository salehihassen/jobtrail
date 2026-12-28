import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { CopyButton, errorMessage, formatDay, Icon, useToast } from "#/components/ui";
import {
	cancelInvite,
	changeRole,
	deleteMyAccount,
	getPeople,
	inviteSomeone,
	passwordResetLink,
	removePerson,
} from "#/fns/people";
import { getServerInfo } from "#/fns/session";
import { authClient } from "#/lib/auth-client";
import type { Role } from "#/lib/domain";

export const Route = createFileRoute("/_app/settings")({
	loader: async ({ context }) => {
		const [server, people] = await Promise.all([
			getServerInfo(),
			context.viewer.role === "admin" ? getPeople() : Promise.resolve(null),
		]);
		return { server, people };
	},
	head: () => ({ meta: [{ title: "Settings, Jobtrail" }] }),
	component: Settings,
});

function Settings() {
	const { server, people } = Route.useLoaderData();
	const base = server.publicUrl.replace(/\/$/, "");

	return (
		<main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
			<h1 className="text-2xl font-bold tracking-tight">Settings</h1>
			<p className="mt-1 text-sm text-muted">
				API keys and agent setup are under{" "}
				<Link to="/agents" className="font-medium text-ink underline underline-offset-2">
					Agents
				</Link>
				.
			</p>

			{people && <People people={people} />}

			<section className="mt-6 rounded-lg border border-rule bg-surface p-5">
				<h2 className="font-bold">This server</h2>
				<dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
					<dt className="text-muted">Address</dt>
					<dd className="font-mono text-[13px]">{base}</dd>
					<dt className="text-muted">Database</dt>
					<dd>{server.database === "postgres" ? "PostgreSQL" : "SQLite"}</dd>
					<dt className="text-muted">File storage</dt>
					<dd>{server.storage === "s3" ? "S3-compatible bucket" : "Local disk"}</dd>
					<dt className="text-muted">AI tailoring</dt>
					<dd>
						{server.aiModel ? (
							<>
								On, using <code className="text-[13px]">{server.aiModel}</code>
							</>
						) : (
							<>
								Off. Set <code className="text-[13px]">AI_BASE_URL</code> and{" "}
								<code className="text-[13px]">AI_MODEL</code> to any OpenAI-compatible endpoint, such as CLIProxyAPI or
								Ollama, to turn it on.
							</>
						)}
					</dd>
				</dl>
			</section>

			<Account />
		</main>
	);
}

type PeopleData = Awaited<ReturnType<typeof getPeople>>;

// Admins invite people and remove accounts. Nobody sees anyone else's data.
function People({ people }: { people: PeopleData }) {
	const router = useRouter();
	const toast = useToast();
	const [email, setEmail] = useState("");
	const [role, setRole] = useState<Role>("member");
	const [link, setLink] = useState<{ url: string; email: string | null } | null>(null);
	const [busy, setBusy] = useState(false);
	const [removing, setRemoving] = useState<string | null>(null);
	const [reset, setReset] = useState<{ userId: string; url: string; email: string; hours: number } | null>(null);
	const [resetting, setResetting] = useState<string | null>(null);

	async function resetLink(userId: string) {
		setResetting(userId);
		try {
			setReset({ userId, ...(await passwordResetLink({ data: { userId } })) });
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		} finally {
			setResetting(null);
		}
	}

	async function invite(event: FormEvent) {
		event.preventDefault();
		setBusy(true);
		try {
			const created = await inviteSomeone({ data: { email: email.trim() || null, role } });
			setLink({ url: created.url, email: created.email });
			setEmail("");
			setRole("member");
			await router.invalidate();
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		} finally {
			setBusy(false);
		}
	}

	async function run(action: () => Promise<unknown>, done: string) {
		try {
			await action();
			await router.invalidate();
			toast(done);
		} catch (error) {
			toast(errorMessage(error), { tone: "error" });
		}
	}

	return (
		<section className="mt-8 rounded-lg border border-rule bg-surface p-5" aria-labelledby="people">
			<h2 id="people" className="flex items-center gap-2 font-bold">
				<Icon name="users" /> People
			</h2>
			<p className="mt-1 text-sm text-muted">
				Everyone gets their own private tracker on this site. As an admin you can invite and remove people, but you
				can't see their applications, resumes or files.
				{people.signupOpen && " Sign-up is open to anyone (ALLOW_SIGNUP is on)."}
			</p>

			<form onSubmit={invite} className="mt-4 flex flex-wrap gap-2">
				<label className="min-w-0 flex-1 basis-56">
					<span className="sr-only">Email (optional)</span>
					<input
						type="email"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						placeholder="Their email (optional, locks the link to it)"
						className="field"
					/>
				</label>
				<label>
					<span className="sr-only">Role</span>
					<select value={role} onChange={(e) => setRole(e.target.value as Role)} className="field !w-auto">
						<option value="member">Member</option>
						<option value="admin">Admin</option>
					</select>
				</label>
				<button type="submit" className="btn-primary" disabled={busy}>
					<Icon name="link" /> Create invite link
				</button>
			</form>

			{link && (
				<div className="animate-in mt-4 rounded-lg border-2 border-offer bg-offer/5 p-4" role="status">
					<p className="text-sm font-semibold">
						Send this link{link.email ? ` to ${link.email}` : ""}. It works once and expires in 7 days.
					</p>
					<div className="mt-2 flex items-center gap-2">
						<code className="min-w-0 flex-1 truncate rounded-md border border-rule bg-surface px-3 py-2 font-mono text-sm">
							{link.url}
						</code>
						<CopyButton value={link.url} />
					</div>
				</div>
			)}

			{reset && (
				<div className="animate-in mt-4 rounded-lg border-2 border-offer bg-offer/5 p-4" role="status">
					<p className="text-sm font-semibold">
						Send this link to {reset.email}. It sets a new password once, expires in {reset.hours} hours, and signs them
						out everywhere.
					</p>
					<div className="mt-2 flex items-center gap-2">
						<code className="min-w-0 flex-1 truncate rounded-md border border-rule bg-surface px-3 py-2 font-mono text-sm">
							{reset.url}
						</code>
						<CopyButton value={reset.url} />
					</div>
				</div>
			)}

			<ul className="mt-4 divide-y divide-rule rounded-lg border border-rule">
				{people.members.map((m) => (
					<li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
						<div className="min-w-0 flex-1">
							<p className="truncate text-sm font-semibold">
								{m.name || m.email}
								{m.you && <span className="ml-1.5 font-normal text-muted">(you)</span>}
							</p>
							<p className="truncate text-xs text-muted">
								{m.email} · joined {formatDay(m.joined.slice(0, 10))} · {m.applications} application
								{m.applications === 1 ? "" : "s"}
							</p>
						</div>
						<label>
							<span className="sr-only">Role for {m.email}</span>
							<select
								value={m.role}
								onChange={(e) =>
									run(
										() => changeRole({ data: { userId: m.id, role: e.target.value as Role } }),
										`${m.name || m.email} is now ${e.target.value === "admin" ? "an admin" : "a member"}`,
									)
								}
								className="rounded-md border border-rule bg-surface px-2 py-1 text-sm"
							>
								<option value="member">Member</option>
								<option value="admin">Admin</option>
							</select>
						</label>
						{!m.you && (
							<button
								type="button"
								className="btn-quiet !py-1 text-sm"
								aria-label={`Reset password for ${m.email}`}
								disabled={resetting === m.id}
								onClick={() => resetLink(m.id)}
							>
								{resetting === m.id ? "Creating link…" : "Reset password"}
							</button>
						)}
						{!m.you &&
							(removing === m.id ? (
								<span className="flex items-center gap-2 text-sm">
									<button
										type="button"
										className="btn-danger !py-1"
										onClick={() =>
											run(async () => {
												await removePerson({ data: { userId: m.id } });
												if (reset?.userId === m.id) setReset(null);
											}, `Removed ${m.email}`)
										}
									>
										Delete account and data
									</button>
									<button type="button" className="btn-quiet !py-1" onClick={() => setRemoving(null)}>
										Cancel
									</button>
								</span>
							) : (
								<button type="button" className="btn-quiet !py-1 text-sm" onClick={() => setRemoving(m.id)}>
									Remove
								</button>
							))}
					</li>
				))}
			</ul>

			{people.invites.length > 0 && (
				<>
					<h3 className="mt-5 text-xs font-semibold tracking-wide text-muted uppercase">Pending invites</h3>
					<ul className="mt-2 divide-y divide-rule rounded-lg border border-rule">
						{people.invites.map((invite) => (
							<li key={invite.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
								<p className="min-w-0 flex-1 truncate">
									{invite.email ?? "Anyone with the link"}
									<span className="text-muted">
										{" "}
										· {invite.role} · expires {formatDay(invite.expiresAt.slice(0, 10))}
									</span>
								</p>
								<button
									type="button"
									className="btn-quiet !py-1 text-sm"
									onClick={() => run(() => cancelInvite({ data: { id: invite.id } }), "Invite cancelled")}
								>
									Cancel invite
								</button>
							</li>
						))}
					</ul>
				</>
			)}
		</section>
	);
}

function Account() {
	const router = useRouter();
	const toast = useToast();
	const [confirm, setConfirm] = useState("");
	const [open, setOpen] = useState(false);
	return (
		<section className="mt-6 rounded-lg border border-rule bg-surface p-5" aria-labelledby="account">
			<h2 id="account" className="font-bold">
				Your account
			</h2>
			<ChangePassword />

			<h3 className="mt-6 border-t border-rule pt-5 font-semibold">Your data</h3>
			<p className="mt-1 text-sm text-muted">
				One JSON file with your applications, timelines, notes, resumes, profile, agent activity and uploaded files.
			</p>
			<a href="/export" download className="btn-quiet mt-3 inline-flex text-sm">
				<Icon name="download" /> Download my data
			</a>

			<h3 className="mt-6 border-t border-rule pt-5 font-semibold text-danger">Delete your account</h3>
			<p className="mt-1 text-sm text-muted">
				Deleting your account removes your applications, resumes, files, profile and API keys from this site for good.
			</p>
			{open ? (
				<form
					className="mt-3 flex flex-wrap items-center gap-2"
					onSubmit={async (event) => {
						event.preventDefault();
						try {
							await deleteMyAccount({ data: { confirm: "delete" } });
							await authClient.signOut().catch(() => {});
							await router.invalidate();
							await router.navigate({ to: "/login" });
						} catch (error) {
							toast(errorMessage(error), { tone: "error" });
						}
					}}
				>
					<label className="min-w-0 flex-1 basis-56">
						<span className="text-sm">Type "delete" to confirm</span>
						<input value={confirm} onChange={(e) => setConfirm(e.target.value)} className="field mt-1" />
					</label>
					<button type="submit" className="btn-danger self-end" disabled={confirm !== "delete"}>
						Delete my account
					</button>
				</form>
			) : (
				<button type="button" className="btn-danger mt-3" onClick={() => setOpen(true)}>
					Delete my account…
				</button>
			)}
		</section>
	);
}

function ChangePassword() {
	const toast = useToast();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const formElement = event.currentTarget;
		const form = new FormData(formElement);
		const newPassword = String(form.get("new"));
		if (newPassword !== String(form.get("confirm"))) {
			setError("The two new passwords don't match.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const result = await authClient.changePassword({
				currentPassword: String(form.get("current")),
				newPassword,
				revokeOtherSessions: true,
			});
			if (result.error) {
				setError(
					result.error.code === "INVALID_PASSWORD"
						? "Your current password isn't right."
						: (result.error.message ?? "That didn't work. Try again."),
				);
				return;
			}
			formElement.reset();
			toast("Password changed. Other devices are signed out.");
		} catch {
			setError("Couldn't reach the server. Check your connection and try again.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<form onSubmit={submit} className="mt-4">
			<h3 className="font-semibold">Change your password</h3>
			<div className="mt-2 grid gap-3 sm:grid-cols-3">
				<label className="min-w-0">
					<span className="text-sm">Current password</span>
					<input name="current" type="password" required autoComplete="current-password" className="field mt-1" />
				</label>
				<label className="min-w-0">
					<span className="text-sm">New password</span>
					<input
						name="new"
						type="password"
						required
						minLength={10}
						autoComplete="new-password"
						className="field mt-1"
					/>
				</label>
				<label className="min-w-0">
					<span className="text-sm">Type it again</span>
					<input
						name="confirm"
						type="password"
						required
						minLength={10}
						autoComplete="new-password"
						className="field mt-1"
					/>
				</label>
			</div>
			{error && (
				<p role="alert" className="mt-2 text-sm text-danger">
					{error}
				</p>
			)}
			<button type="submit" className="btn-primary mt-3" disabled={busy}>
				Change password
			</button>
			<p className="mt-2 text-xs text-muted">At least 10 characters. Your other devices are signed out.</p>
		</form>
	);
}
