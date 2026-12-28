import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { RouteLine } from "#/components/RouteLine";
import { authClient } from "#/lib/auth-client";

// Where a reset link from an admin lands. The token works once.
export const Route = createFileRoute("/reset-password")({
	validateSearch: z.object({ token: z.string().max(200).optional() }),
	head: () => ({ meta: [{ title: "Choose a new password, Jobtrail" }] }),
	component: ResetPassword,
});

function ResetPassword() {
	const { token } = Route.useSearch();
	const router = useRouter();
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [done, setDone] = useState(false);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const password = String(form.get("password"));
		if (password !== String(form.get("confirm"))) {
			setError("The two passwords don't match.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const result = await authClient.resetPassword({ newPassword: password, token: token ?? "" });
			if (result.error) {
				setError(
					result.error.code === "INVALID_TOKEN"
						? "This link has expired or was already used. Ask an admin for a new one."
						: (result.error.message ?? "That didn't work. Try again."),
				);
				return;
			}
			setDone(true);
			await router.invalidate();
		} catch {
			setError("Couldn't reach the server. Check your connection and try again.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-12">
			<RouteLine className="mb-8 w-40" />
			<h1 className="text-3xl font-bold tracking-tight">Choose a new password</h1>
			{!token ? (
				<p role="alert" className="mt-4 text-sm text-danger">
					This page needs the reset link an admin gave you. Ask them for a new one.
				</p>
			) : done ? (
				<div role="status" className="mt-6 space-y-4">
					<p className="text-muted">Your password is changed, and you're signed out everywhere else.</p>
					<Link to="/login" className="btn-primary inline-flex">
						Sign in
					</Link>
				</div>
			) : (
				<form onSubmit={submit} className="mt-8 space-y-4">
					<div>
						<label className="label" htmlFor="password">
							New password
						</label>
						<input
							id="password"
							name="password"
							type="password"
							required
							minLength={10}
							className="field"
							autoComplete="new-password"
						/>
						<p className="mt-1 text-xs text-muted">At least 10 characters.</p>
					</div>
					<div>
						<label className="label" htmlFor="confirm">
							Type it again
						</label>
						<input
							id="confirm"
							name="confirm"
							type="password"
							required
							minLength={10}
							className="field"
							autoComplete="new-password"
						/>
					</div>
					{error && (
						<p role="alert" className="text-sm text-danger">
							{error}
						</p>
					)}
					<button type="submit" className="btn-primary w-full" disabled={busy}>
						Set password
					</button>
				</form>
			)}
		</main>
	);
}
