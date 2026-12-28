import { apiKey } from "@better-auth/api-key";
import { APIError, betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import type { Config } from "./config";
import type { Db } from "./db";
import { addMember, claimInvite, countUsers, finishInvite, PeopleError } from "./members";
import { deliverResetToken, forgetResetLinks, resetLinkHours } from "./passwords";

// Sign-up sends the invite token in this header.
export const inviteHeader = "x-jobtrail-invite";

function inviteToken(context: { headers?: Headers; request?: Request } | null | undefined): string | null {
	return context?.headers?.get(inviteHeader) ?? context?.request?.headers.get(inviteHeader) ?? null;
}

export function createAuth(config: Config, { db, dialect, kind }: Db) {
	return betterAuth({
		baseURL: config.PUBLIC_URL,
		// Only used outside production, where a fixed key is fine.
		secret: config.AUTH_SECRET ?? "jobtrail-development-secret-change-me",
		trustedOrigins: config.TRUSTED_ORIGINS,
		database: { dialect, type: kind },
		emailAndPassword: {
			enabled: true,
			minPasswordLength: 10,
			// No email is sent: admins create reset links (see passwords.ts).
			sendResetPassword: async ({ user, token }) => deliverResetToken(user.id, token),
			resetPasswordTokenExpiresIn: resetLinkHours * 60 * 60,
			revokeSessionsOnPasswordReset: true,
		},
		// Every replica must see the same counts.
		rateLimit: { storage: "database" },
		// Reset links come only from admins (see passwords.ts); nobody can ask
		// for one over HTTP. Server code still calls the endpoint directly.
		disabledPaths: ["/request-password-reset"],
		telemetry: { enabled: false },
		databaseHooks: {
			// A new password, however it was set, retires outstanding reset links.
			account: {
				update: {
					async after(account) {
						if (account.userId) await forgetResetLinks(db, account.userId);
					},
				},
			},
			user: {
				create: {
					// Who may create an account: the very first person, anyone while
					// ALLOW_SIGNUP is on, and otherwise only someone with an invite.
					async before(user, context) {
						if ((await countUsers(db)) === 0 || config.ALLOW_SIGNUP) return;
						const token = inviteToken(context);
						if (!token) {
							throw new APIError("FORBIDDEN", {
								message: "Sign-up here is by invitation. Ask an admin of this site for an invite link.",
							});
						}
						try {
							await claimInvite(db, token, user.email);
						} catch (error) {
							if (error instanceof PeopleError) throw new APIError("FORBIDDEN", { message: error.message });
							throw error;
						}
					},
					async after(user, context) {
						const token = inviteToken(context);
						await addMember(db, user.id, token ? await finishInvite(db, token, user.id) : "member");
					},
				},
			},
		},
		plugins: [
			// Keys for the browser extension, scripts and AI agents. Sent as
			// "Authorization: Bearer <key>" to /api/v1 and /mcp.
			apiKey({
				defaultPrefix: "jt_",
				rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 600 },
			}),
			tanstackStartCookies(),
		],
	});
}

export type Auth = ReturnType<typeof createAuth>;

export async function migrateAuth(auth: Auth): Promise<void> {
	const { runMigrations } = await getMigrations(auth.options);
	await runMigrations();
}
