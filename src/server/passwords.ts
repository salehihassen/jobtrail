import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "kysely";
import type { AppContext } from "./context";
import { PeopleError } from "./members";

// Jobtrail sends no email, so a forgotten password is reset with a link an
// admin creates and passes on. Better Auth makes the token and sends it to
// sendResetPassword (see auth.ts), which hands it back here. Reset requests
// from anywhere else go nowhere.
const captured = new AsyncLocalStorage<{ userId: string; deliver: (token: string) => void }>();

export function deliverResetToken(userId: string, token: string): void {
	const pending = captured.getStore();
	if (pending?.userId === userId) pending.deliver(token);
}

// Only the newest link works: earlier ones (a double click, a link sent to
// the wrong place) stop working, and so do all of them once the password
// changes some other way.
export async function forgetResetLinks(db: AppContext["db"], userId: string): Promise<void> {
	await sql`delete from verification where identifier like 'reset-password:%' and value = ${userId}`.execute(db);
}

// How long a reset link works.
export const resetLinkHours = 24;

export async function createResetLink(ctx: AppContext, userId: string): Promise<{ url: string; email: string }> {
	const { rows } = await sql<{ email: string }>`select email from "user" where id = ${userId}`.execute(ctx.db);
	const email = rows[0]?.email;
	if (!email) throw new PeopleError("That account doesn't exist.");
	await forgetResetLinks(ctx.db, userId);
	let token: string | undefined;
	await captured.run(
		{
			userId,
			deliver: (value) => {
				token = value;
			},
		},
		() => ctx.auth.api.requestPasswordReset({ body: { email } }),
	);
	if (!token) throw new Error("Couldn't create a reset link.");
	const url = new URL("/reset-password", ctx.config.PUBLIC_URL);
	url.searchParams.set("token", token);
	return { url: url.toString(), email };
}
