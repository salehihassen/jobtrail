import { redirect } from "@tanstack/react-router";
import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { aiEnabled } from "#/server/config";
import { app } from "#/server/context";
import { countUsers, describeInvite, roleOf } from "#/server/members";

async function currentSession() {
	const { auth } = await app();
	return auth.api.getSession({ headers: getRequestHeaders() });
}

// Signed-in server functions get the app context and the user's id.
export const signedIn = createMiddleware({ type: "function" }).server(async ({ next }) => {
	const session = await currentSession();
	if (!session) throw redirect({ to: "/login" });
	return next({ context: { app: await app(), userId: session.user.id } });
});

// Admins manage who has an account. They never see anyone else's data.
export const adminOnly = createMiddleware({ type: "function" })
	.middleware([signedIn])
	.server(async ({ next, context }) => {
		if ((await roleOf(context.app.db, context.userId)) !== "admin") throw new Error("Only admins can do that.");
		return next();
	});

export const getViewer = createServerFn({ method: "GET" }).handler(async () => {
	const session = await currentSession();
	if (!session) return null;
	return {
		id: session.user.id,
		name: session.user.name,
		email: session.user.email,
		role: await roleOf((await app()).db, session.user.id),
		aiEnabled: aiEnabled(),
	};
});

// The sign-in page offers account creation only while it would succeed:
// on first run, while sign-up is open, or with a working invite link.
export const getSignupState = createServerFn({ method: "GET" })
	.validator(z.object({ invite: z.string().max(200).optional() }))
	.handler(async ({ data }) => {
		const { db, config } = await app();
		const hasUsers = (await countUsers(db)) > 0;
		const invite = data.invite ? await describeInvite(db, data.invite) : null;
		return {
			firstRun: !hasUsers,
			signupOpen: !hasUsers || config.ALLOW_SIGNUP || Boolean(invite),
			invite,
			inviteInvalid: Boolean(data.invite && !invite),
		};
	});

// Shown on the settings page; only to a signed-in person.
export const getServerInfo = createServerFn({ method: "GET" }).handler(async () => {
	const session = await currentSession();
	if (!session) throw redirect({ to: "/login" });
	const { config, database } = await app();
	return {
		publicUrl: config.PUBLIC_URL,
		database: database.kind,
		storage: config.STORAGE_DRIVER,
		aiModel: aiEnabled() ? (config.AI_MODEL ?? null) : null,
	};
});
