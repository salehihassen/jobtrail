import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { type Dialect, Kysely, PostgresDialect, type SqliteDatabase, SqliteDialect } from "kysely";
import pg from "pg";
import type { Database } from "./schema";

export type DatabaseKind = "sqlite" | "postgres";

export interface Db {
	db: Kysely<Database>;
	dialect: Dialect;
	kind: DatabaseKind;
	// Runs fn while holding a lock that other replicas also take; used for
	// migrations, so two Pods starting together don't both run them.
	withMigrationLock<T>(fn: () => Promise<T>): Promise<T>;
	close(): Promise<void>;
}

export function openDatabase(url: string): Db {
	if (url.startsWith("postgres://") || url.startsWith("postgresql://")) return openPostgres(url);
	if (url.startsWith("sqlite:")) return openSqlite(url.slice("sqlite:".length));
	throw new Error("DATABASE_URL must start with sqlite: or postgres://");
}

function openPostgres(connectionString: string): Db {
	const pool = new pg.Pool({ connectionString, max: Number(process.env.DATABASE_POOL_MAX ?? 10) });
	const dialect = new PostgresDialect({ pool });
	return {
		db: new Kysely<Database>({ dialect }),
		dialect,
		kind: "postgres",
		async withMigrationLock(fn) {
			const client = await pool.connect();
			try {
				// An arbitrary key that identifies this app's migrations.
				await client.query("select pg_advisory_lock(7362491)");
				return await fn();
			} finally {
				await client.query("select pg_advisory_unlock(7362491)").catch(() => {});
				client.release();
			}
		},
		close: () => pool.end(),
	};
}

function openSqlite(path: string): Db {
	if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
	const sqlite = new DatabaseSync(path);
	sqlite.exec("pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;");
	const dialect = new SqliteDialect({ database: nodeSqlite(sqlite) });
	return {
		db: new Kysely<Database>({ dialect }),
		dialect,
		kind: "sqlite",
		// One process owns a SQLite file, so there is nothing to coordinate.
		withMigrationLock: (fn) => fn(),
		async close() {
			if (sqlite.isOpen) sqlite.close();
		},
	};
}

// Kysely's SQLite dialect expects better-sqlite3's interface; node:sqlite is
// close enough to adapt in a few lines and needs no native module.
function nodeSqlite(sqlite: DatabaseSync): SqliteDatabase {
	const toParams = (parameters: ReadonlyArray<unknown>) => parameters.map(toSqlite);
	return {
		close: () => sqlite.close(),
		prepare(sql) {
			const statement = sqlite.prepare(sql);
			return {
				reader: statement.columns().length > 0,
				all: (parameters) => statement.all(...toParams(parameters)),
				run: (parameters) => statement.run(...toParams(parameters)),
				iterate: (parameters) => statement.iterate(...toParams(parameters)),
			};
		},
	};
}

function toSqlite(value: unknown): SQLInputValue {
	if (value === undefined || value === null) return null;
	if (typeof value === "boolean") return value ? 1 : 0;
	if (value instanceof Date) return value.toISOString();
	if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") return value;
	if (value instanceof Uint8Array) return value;
	throw new TypeError(`SQLite can't store a ${typeof value} parameter`);
}
