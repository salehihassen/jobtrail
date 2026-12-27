import { type Auth, createAuth, migrateAuth } from "./auth";
import { type Config, config } from "./config";
import { type Db, openDatabase } from "./db";
import { migrateApp } from "./db/migrations";
import { createStorage, type Storage } from "./storage";

export interface AppContext {
	config: Config;
	database: Db;
	db: Db["db"];
	auth: Auth;
	storage: Storage;
}

export async function createContext(cfg: Config): Promise<AppContext> {
	const database = openDatabase(cfg.DATABASE_URL);
	const auth = createAuth(cfg, database);
	await database.withMigrationLock(async () => {
		await migrateAuth(auth);
		await migrateApp(database.db);
	});
	return { config: cfg, database, db: database.db, auth, storage: createStorage(cfg) };
}

let pending: Promise<AppContext> | undefined;

// The process-wide context, created (and the database migrated) on first use.
export function app(): Promise<AppContext> {
	pending ??= createContext(config()).catch((error) => {
		pending = undefined;
		throw error;
	});
	return pending;
}
