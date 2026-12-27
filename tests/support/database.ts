import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

export interface TestEnvironment {
	/** A throwaway directory for uploaded files (and the SQLite database). */
	dir: string;
	databaseUrl: string;
	kind: "sqlite" | "postgres";
	/** Drops the database and deletes the directory. */
	cleanup(): Promise<void>;
}

// Each test file gets its own empty database. With TEST_POSTGRES_URL set
// (a server the tests may create databases on, such as
// postgres://postgres:postgres@localhost:5432/postgres) that is a new
// PostgreSQL database; otherwise a SQLite file.
export async function testEnvironment(name: string): Promise<TestEnvironment> {
	const dir = mkdtempSync(join(tmpdir(), `jobtrail-${name}-`));
	const server = process.env.TEST_POSTGRES_URL;
	if (!server) {
		return {
			dir,
			databaseUrl: `sqlite:${join(dir, "test.db")}`,
			kind: "sqlite",
			async cleanup() {
				rmSync(dir, { recursive: true, force: true });
			},
		};
	}

	const database = `jobtrail_test_${name.replace(/\W/g, "_")}_${randomBytes(4).toString("hex")}`;
	await admin(server, `create database ${database}`);
	const url = new URL(server);
	url.pathname = `/${database}`;
	return {
		dir,
		databaseUrl: url.toString(),
		kind: "postgres",
		async cleanup() {
			await admin(server, `drop database if exists ${database} with (force)`);
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

async function admin(server: string, statement: string) {
	const client = new pg.Client({ connectionString: server });
	await client.connect();
	try {
		await client.query(statement);
	} finally {
		await client.end();
	}
}
