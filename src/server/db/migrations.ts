import { type Kysely, sql } from "kysely";
import { type Migration, type MigrationProvider, Migrator } from "kysely/migration";

// Each migration must run on both SQLite and PostgreSQL, so use only the
// portable column types: text, integer and bigint. Never edit a released
// migration; add a new one.
const migrations: Record<string, Migration> = {
	"0001_initial": {
		// biome-ignore lint/suspicious/noExplicitAny: see migrateApp.
		async up(db: Kysely<any>) {
			await db.schema
				.createTable("application")
				.addColumn("id", "text", (c) => c.primaryKey())
				.addColumn("user_id", "text", (c) => c.notNull())
				.addColumn("company", "text", (c) => c.notNull())
				.addColumn("title", "text", (c) => c.notNull())
				.addColumn("location", "text")
				.addColumn("job_type", "text")
				.addColumn("salary", "text")
				.addColumn("url", "text")
				.addColumn("description", "text")
				.addColumn("notes", "text", (c) => c.notNull().defaultTo(""))
				.addColumn("status", "text", (c) => c.notNull())
				.addColumn("favorite", "integer", (c) => c.notNull().defaultTo(0))
				.addColumn("archived", "integer", (c) => c.notNull().defaultTo(0))
				.addColumn("source", "text", (c) => c.notNull())
				.addColumn("created_at", "text", (c) => c.notNull())
				.addColumn("updated_at", "text", (c) => c.notNull())
				.execute();
			await db.schema
				.createIndex("application_user_archived")
				.on("application")
				.columns(["user_id", "archived", "updated_at"])
				.execute();
			await db.schema.createIndex("application_user_url").on("application").columns(["user_id", "url"]).execute();

			await db.schema
				.createTable("application_stage")
				.addColumn("application_id", "text", (c) => c.notNull().references("application.id").onDelete("cascade"))
				.addColumn("stage", "text", (c) => c.notNull())
				.addColumn("date", "text", (c) => c.notNull())
				.addPrimaryKeyConstraint("application_stage_pk", ["application_id", "stage"])
				.execute();

			await db.schema
				.createTable("document")
				.addColumn("id", "text", (c) => c.primaryKey())
				.addColumn("user_id", "text", (c) => c.notNull())
				.addColumn("application_id", "text", (c) => c.references("application.id").onDelete("cascade"))
				.addColumn("kind", "text", (c) => c.notNull())
				.addColumn("filename", "text", (c) => c.notNull())
				.addColumn("content_type", "text", (c) => c.notNull())
				.addColumn("size", "bigint", (c) => c.notNull())
				.addColumn("storage_key", "text", (c) => c.notNull())
				.addColumn("created_at", "text", (c) => c.notNull())
				.execute();
			await db.schema.createIndex("document_application").on("document").columns(["application_id"]).execute();

			await db.schema
				.createTable("resume")
				.addColumn("id", "text", (c) => c.primaryKey())
				.addColumn("user_id", "text", (c) => c.notNull())
				.addColumn("application_id", "text", (c) => c.references("application.id").onDelete("cascade"))
				.addColumn("name", "text", (c) => c.notNull())
				.addColumn("content", "text", (c) => c.notNull())
				.addColumn("source", "text", (c) => c.notNull())
				.addColumn("created_at", "text", (c) => c.notNull())
				.addColumn("updated_at", "text", (c) => c.notNull())
				.execute();
			await db.schema.createIndex("resume_user").on("resume").columns(["user_id", "application_id"]).execute();

			await db.schema
				.createTable("profile")
				.addColumn("user_id", "text", (c) => c.primaryKey())
				.addColumn("data", "text", (c) => c.notNull())
				.addColumn("updated_at", "text", (c) => c.notNull())
				.execute();
		},
	},
	"0002_people_priority_activity": {
		// biome-ignore lint/suspicious/noExplicitAny: see migrateApp.
		async up(db: Kysely<any>) {
			await db.schema.alterTable("application").addColumn("priority", "text").execute();

			// Each account's role on this instance. The first account is the admin.
			await db.schema
				.createTable("member")
				.addColumn("user_id", "text", (c) => c.primaryKey())
				.addColumn("role", "text", (c) => c.notNull())
				.addColumn("created_at", "text", (c) => c.notNull())
				.execute();
			await sql`insert into member (user_id, role, created_at)
				select id, case when id = (select id from "user" order by "createdAt" limit 1) then 'admin' else 'member' end, ${new Date().toISOString()}
				from "user"`.execute(db);

			// Single-use sign-up links. Only a hash of the token is stored.
			await db.schema
				.createTable("invite")
				.addColumn("id", "text", (c) => c.primaryKey())
				.addColumn("token_hash", "text", (c) => c.notNull().unique())
				.addColumn("created_by", "text", (c) => c.notNull())
				.addColumn("email", "text")
				.addColumn("role", "text", (c) => c.notNull())
				.addColumn("expires_at", "text", (c) => c.notNull())
				.addColumn("used_at", "text")
				.addColumn("used_by", "text")
				.addColumn("created_at", "text", (c) => c.notNull())
				.execute();

			// What agents, scripts and the extension changed, so people can see it.
			await db.schema
				.createTable("activity")
				.addColumn("id", "text", (c) => c.primaryKey())
				.addColumn("user_id", "text", (c) => c.notNull())
				.addColumn("application_id", "text", (c) => c.references("application.id").onDelete("cascade"))
				.addColumn("source", "text", (c) => c.notNull())
				.addColumn("actor", "text")
				.addColumn("summary", "text", (c) => c.notNull())
				.addColumn("created_at", "text", (c) => c.notNull())
				.execute();
			await db.schema.createIndex("activity_user").on("activity").columns(["user_id", "created_at"]).execute();
			await db.schema
				.createIndex("activity_application")
				.on("activity")
				.columns(["application_id", "created_at"])
				.execute();
		},
	},
};

const provider: MigrationProvider = { getMigrations: async () => migrations };

// biome-ignore lint/suspicious/noExplicitAny: migrations run against whatever schema exists at the time.
export async function migrateApp(db: Kysely<any>): Promise<void> {
	const { error, results } = await new Migrator({ db, provider }).migrateToLatest();
	for (const result of results ?? []) {
		if (result.status === "Error") console.error(`Migration ${result.migrationName} failed`);
	}
	if (error) throw error;
}
