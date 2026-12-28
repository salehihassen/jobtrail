import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "kysely";
import type { AppContext } from "./context";
import { PeopleError } from "./members";

// Jobtrail sends no email, so a forgotten password is reset with a link an
// admin creates and passes on. Better Auth makes the token and sends it to
// sendResetPassword (see auth.ts), which hands it back here. Reset requests
// from anywhere else go nowhere.
const captured = new AsyncLocalStorage<(token: string) => void>();

export function deliverResetToken(token: string): void {
	captured.getStore()?.(token);
}

// How long a reset link works.
export const resetLinkHours = 24;

export async function createResetLink(ctx: AppContext, userId: string): Promise<{ url: string; email: string }> {
	const { rows } = await sql<{ email: string }>`select email from "user" where id = ${userId}`.execute(ctx.db);
	const email = rows[0]?.email;
	if (!email) throw new PeopleError("That account doesn't exist.");
	let token: string | undefined;
	await captured.run(
		(value) => {
			token = value;
		},
		() => ctx.auth.api.requestPasswordReset({ body: { email } }),
	);
	if (!token) throw new Error("Couldn't create a reset link.");
	const url = new URL("/reset-password", ctx.config.PUBLIC_URL);
	url.searchParams.set("token", token);
	return { url: url.toString(), email };
}
