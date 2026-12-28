import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { roles } from "#/lib/domain";
import {
	createInvite,
	inviteInput,
	listInvites,
	listMembers,
	removeAccount,
	revokeInvite,
	setRole,
} from "#/server/members";
import { createResetLink, resetLinkHours } from "#/server/passwords";
import { adminOnly, signedIn } from "./session";

// Account management. Each call is written out in full; see tracker.ts.

export const getPeople = createServerFn({ method: "GET" })
	.middleware([adminOnly])
	.handler(async ({ context: { app, userId } }) => ({
		members: (await listMembers(app.db)).map((member) => ({ ...member, you: member.id === userId })),
		invites: await listInvites(app.db),
		signupOpen: app.config.ALLOW_SIGNUP,
	}));

export const inviteSomeone = createServerFn({ method: "POST" })
	.middleware([adminOnly])
	.validator(inviteInput)
	.handler(async ({ data, context: { app, userId } }) => {
		const invite = await createInvite(app.db, userId, data);
		return { ...invite, url: `${app.config.PUBLIC_URL}/login?invite=${invite.token}` };
	});

export const cancelInvite = createServerFn({ method: "POST" })
	.middleware([adminOnly])
	.validator(z.object({ id: z.string() }))
	.handler(({ data, context: { app } }) => revokeInvite(app.db, data.id));

export const changeRole = createServerFn({ method: "POST" })
	.middleware([adminOnly])
	.validator(z.object({ userId: z.string(), role: z.enum(roles) }))
	.handler(({ data, context: { app } }) => setRole(app.db, data.userId, data.role));

export const removePerson = createServerFn({ method: "POST" })
	.middleware([adminOnly])
	.validator(z.object({ userId: z.string() }))
	.handler(async ({ data, context: { app, userId } }) => {
		if (data.userId === userId) throw new Error("To delete your own account, use Delete my account.");
		await removeAccount(app.db, app.storage, data.userId);
	});

// Anyone can delete their own account and everything in it.
export const deleteMyAccount = createServerFn({ method: "POST" })
	.middleware([signedIn])
	.validator(z.object({ confirm: z.literal("delete") }))
	.handler(async ({ context: { app, userId } }) => {
		await removeAccount(app.db, app.storage, userId);
	});

// A one-time link that lets someone set a new password, for an admin to
// pass on. Jobtrail sends no email.
export const passwordResetLink = createServerFn({ method: "POST" })
	.middleware([adminOnly])
	.validator(z.object({ userId: z.string() }))
	.handler(async ({ data, context: { app } }) => ({
		...(await createResetLink(app, data.userId)),
		hours: resetLinkHours,
	}));
