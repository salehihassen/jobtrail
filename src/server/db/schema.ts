import type { Selectable } from "kysely";
import type { DocumentKind, Priority, ResumeSource, Role, Source, Stage } from "#/lib/domain";

// Column types are kept to what SQLite and PostgreSQL store the same way:
// text (timestamps are ISO 8601 strings, which sort correctly), and integers
// (flags are 0 or 1), so every query returns the same shapes on both.

export interface ApplicationTable {
	id: string;
	user_id: string;
	company: string;
	title: string;
	location: string | null;
	job_type: string | null;
	salary: string | null;
	url: string | null;
	description: string | null;
	notes: string;
	status: Stage;
	favorite: number;
	priority: Priority | null;
	archived: number;
	source: Source;
	created_at: string;
	updated_at: string;
}

// The date an application reached each stage, shown as its timeline.
export interface ApplicationStageTable {
	application_id: string;
	stage: Stage;
	date: string;
}

export interface DocumentTable {
	id: string;
	user_id: string;
	application_id: string | null;
	kind: DocumentKind;
	filename: string;
	content_type: string;
	size: number;
	storage_key: string;
	created_at: string;
}

export interface ResumeTable {
	id: string;
	user_id: string;
	// Null for a base resume; set for a version tailored to one application.
	application_id: string | null;
	name: string;
	content: string;
	source: ResumeSource;
	created_at: string;
	updated_at: string;
}

export interface ProfileTable {
	user_id: string;
	// JSON, validated by profileSchema on the way in and out.
	data: string;
	updated_at: string;
}

export interface MemberTable {
	user_id: string;
	role: Role;
	created_at: string;
}

export interface InviteTable {
	id: string;
	token_hash: string;
	created_by: string;
	// When set, only this address can use the invite.
	email: string | null;
	role: Role;
	expires_at: string;
	used_at: string | null;
	used_by: string | null;
	created_at: string;
}

export interface ActivityTable {
	id: string;
	user_id: string;
	application_id: string | null;
	source: Source;
	// The API key's name, such as "Claude Code on my laptop".
	actor: string | null;
	summary: string;
	created_at: string;
}

export interface Database {
	application: ApplicationTable;
	application_stage: ApplicationStageTable;
	document: DocumentTable;
	resume: ResumeTable;
	profile: ProfileTable;
	member: MemberTable;
	invite: InviteTable;
	activity: ActivityTable;
}

export type ApplicationRow = Selectable<ApplicationTable>;
export type DocumentRow = Selectable<DocumentTable>;
export type ResumeRow = Selectable<ResumeTable>;
