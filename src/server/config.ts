import { z } from "zod";

// Everything the server reads from the environment, validated once.
const optional = z
	.string()
	.trim()
	.transform((value) => value || undefined)
	.optional();
// A comma-separated list.
const list = z
	.string()
	.default("")
	.transform((value) =>
		value
			.split(",")
			.map((item) => item.trim())
			.filter(Boolean),
	);

const schema = z.object({
	NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
	// sqlite:<path> (the default) or postgres://user:pass@host/db
	DATABASE_URL: z.string().default("sqlite:./data/jobtrail.db"),
	// The URL people open in a browser; also the auth origin.
	PUBLIC_URL: z.url().default("http://localhost:3000"),
	// Comma-separated extra origins allowed to sign in, such as a
	// chrome-extension:// or moz-extension:// origin.
	TRUSTED_ORIGINS: list,
	// Which request headers carry the client's IP (for sign-in rate limits),
	// and which proxies may add to them. Better Auth reads a single-address
	// x-forwarded-for by default, which is what Traefik in k3s sends.
	CLIENT_IP_HEADERS: list,
	TRUSTED_PROXIES: list.pipe(z.array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]))),
	AUTH_SECRET: optional,
	// Anyone may create an account while no account exists. Set to true to
	// keep sign-up open after that.
	ALLOW_SIGNUP: z.stringbool().default(false),

	STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
	STORAGE_DIR: z.string().default("./data/files"),
	S3_ENDPOINT: optional,
	S3_REGION: z.string().default("garage"),
	S3_BUCKET: optional,
	S3_ACCESS_KEY_ID: optional,
	S3_SECRET_ACCESS_KEY: optional,
	MAX_UPLOAD_MB: z.coerce.number().positive().default(10),

	// Any OpenAI-compatible endpoint, such as CLIProxyAPI or Ollama.
	AI_BASE_URL: optional,
	AI_API_KEY: optional,
	AI_MODEL: optional,
});

export type Config = z.infer<typeof schema>;

export function parseConfig(env: Record<string, string | undefined>): Config {
	const config = schema.parse(env);
	if (config.NODE_ENV === "production" && !config.AUTH_SECRET) {
		throw new Error("Set AUTH_SECRET (at least 32 random characters) in production.");
	}
	if (config.STORAGE_DRIVER === "s3") {
		for (const key of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
			if (!config[key]) throw new Error(`Set ${key} when STORAGE_DRIVER=s3.`);
		}
	}
	return config;
}

let cached: Config | undefined;

export function config(): Config {
	cached ??= parseConfig(process.env);
	return cached;
}

export function aiEnabled(): boolean {
	const { AI_BASE_URL, AI_MODEL } = config();
	return Boolean(AI_BASE_URL && AI_MODEL);
}
