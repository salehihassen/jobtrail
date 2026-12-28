import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { RouteLine } from "#/components/RouteLine";
import { getSignupState } from "#/fns/session";
import { authClient } from "#/lib/auth-client";

export const Route = createFileRoute("/login")({
	validateSearch: z.object({ invite: z.string().max(200).optional() }),
	beforeLoad: ({ context }) => {
		if (context.viewer) throw redirect({ to: "/" });
	},
	loaderDeps: ({ search }) => ({ invite: search.invite }),
	loader: ({ deps }) => getSignupState({ data: { invite: deps.invite } }),
	head: () => ({ meta: [{ title: "Sign in to Jobtrail" }] }),
	component: Login,
});

function Login() {
	const { firstRun, signupOpen, invite, inviteInvalid } = Route.useLoaderData();
	const { invite: token } = Route.useSearch();
	const router = useRouter();
	const [mode, setMode] = useState<"signin" | "signup">(firstRun || invite ? "signup" : "signin");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const email = String(form.get("email"));
		const password = String(form.get("password"));
		setBusy(true);
		setError(null);
		const result =
			mode === "signup"
				? await authClient.signUp.email({
						email,
						password,
						name: String(form.get("name") || email),
						// The server checks the invite before it creates the account.
						fetchOptions: invite && token ? { headers: { "x-jobtrail-invite": token } } : undefined,
					})
				: await authClient.signIn.email({ email, password });
		setBusy(false);
		if (result.error) {
			setError(result.error.message ?? "That didn't work. Check your details and try again.");
			return;
		}
		await router.invalidate();
		await router.navigate({ to: "/" });
	}

	return (
		<main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-12">
			<RouteLine className="mb-8 w-40" />
			<h1 className="text-3xl font-bold tracking-tight">Jobtrail</h1>
			<p className="mt-1 text-muted">
				{firstRun
					? "Create the first account. You'll be this site's admin, and can invite others later."
					: invite && mode === "signup"
						? `${invite.invitedBy} invited you. Create your account; what you track is visible only to you.`
						: "Every application you send, and where it stands."}
			</p>
			{inviteInvalid && (
				<p role="alert" className="mt-4 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
					This invite link has expired or was already used. Ask whoever sent it for a new one, or sign in if you already
					have an account.
				</p>
			)}

			<form onSubmit={submit} className="mt-8 space-y-4">
				{mode === "signup" && (
					<div>
						<label className="label" htmlFor="name">
							Name
						</label>
						<input id="name" name="name" className="field" autoComplete="name" />
					</div>
				)}
				<div>
					<label className="label" htmlFor="email">
						Email
					</label>
					<input
						id="email"
						name="email"
						type="email"
						required
						className="field"
						autoComplete="email"
						defaultValue={mode === "signup" ? (invite?.email ?? undefined) : undefined}
						readOnly={mode === "signup" && Boolean(invite?.email)}
					/>
					{mode === "signup" && invite?.email && (
						<p className="mt-1 text-xs text-muted">This invite is for this address.</p>
					)}
				</div>
				<div>
					<label className="label" htmlFor="password">
						Password
					</label>
					<input
						id="password"
						name="password"
						type="password"
						required
						minLength={mode === "signup" ? 10 : undefined}
						className="field"
						autoComplete={mode === "signup" ? "new-password" : "current-password"}
					/>
					{mode === "signup" && <p className="mt-1 text-xs text-muted">At least 10 characters.</p>}
				</div>
				{error && (
					<p role="alert" className="text-sm text-danger">
						{error}
					</p>
				)}
				<button type="submit" className="btn-primary w-full" disabled={busy}>
					{mode === "signup" ? "Create account" : "Sign in"}
				</button>
			</form>

			{!signupOpen && mode === "signin" && (
				<p className="mt-6 text-sm text-muted">New here? Ask an admin of this site for an invite link.</p>
			)}
			{mode === "signin" && !firstRun && (
				<p className="mt-2 text-sm text-muted">Forgot your password? Ask an admin of this site for a reset link.</p>
			)}
			{signupOpen && !firstRun && (
				<button
					type="button"
					className="mt-4 text-sm text-muted underline underline-offset-2"
					onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
				>
					{mode === "signin" ? "Create an account instead" : "Sign in instead"}
				</button>
			)}
		</main>
	);
}
