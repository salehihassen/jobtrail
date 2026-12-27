import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { AwsClient } from "aws4fetch";
import type { Config } from "./config";

export type Bytes = Uint8Array<ArrayBuffer>;

// Where uploaded files live: a directory for one machine, or any
// S3-compatible bucket (Garage, MinIO, AWS) so every replica sees them.
export interface Storage {
	put(key: string, body: Bytes, contentType: string): Promise<void>;
	get(key: string): Promise<Bytes | null>;
	delete(key: string): Promise<void>;
	check(): Promise<void>;
}

export function createStorage(config: Config): Storage {
	if (config.STORAGE_DRIVER === "s3") {
		const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION } = config;
		if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
			throw new Error("S3 storage needs S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY.");
		}
		return s3Storage({
			endpoint: S3_ENDPOINT,
			bucket: S3_BUCKET,
			region: S3_REGION,
			accessKeyId: S3_ACCESS_KEY_ID,
			secretAccessKey: S3_SECRET_ACCESS_KEY,
		});
	}
	return localStorage(config.STORAGE_DIR);
}

export function localStorage(directory: string): Storage {
	const root = resolve(directory);
	const path = (key: string) => {
		const full = resolve(root, key);
		if (!full.startsWith(root + sep)) throw new Error(`Invalid storage key: ${key}`);
		return full;
	};
	return {
		async put(key, body) {
			const file = path(key);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, body);
		},
		async get(key) {
			try {
				return new Uint8Array(await readFile(path(key)));
			} catch (error) {
				if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
				throw error;
			}
		},
		async delete(key) {
			await rm(path(key), { force: true });
		},
		async check() {
			await mkdir(root, { recursive: true });
			await writeFile(join(root, ".ready"), "");
		},
	};
}

export interface S3Options {
	endpoint: string;
	bucket: string;
	region: string;
	accessKeyId: string;
	secretAccessKey: string;
	fetch?: typeof fetch;
}

// Path-style requests (endpoint/bucket/key), which Garage and MinIO expect.
export function s3Storage(options: S3Options): Storage {
	const client = new AwsClient({
		accessKeyId: options.accessKeyId,
		secretAccessKey: options.secretAccessKey,
		region: options.region,
		service: "s3",
	});
	const send = options.fetch ?? fetch;
	const base = `${options.endpoint.replace(/\/+$/, "")}/${encodeURIComponent(options.bucket)}`;
	const url = (key: string) => `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
	const request = async (target: string, init: RequestInit = {}) => send(await client.sign(target, init));

	return {
		async put(key, body, contentType) {
			const response = await request(url(key), {
				method: "PUT",
				body,
				headers: { "content-type": contentType },
			});
			if (!response.ok) throw new Error(`S3 upload failed: ${response.status} ${await response.text()}`);
		},
		async get(key) {
			const response = await request(url(key));
			if (response.status === 404) return null;
			if (!response.ok) throw new Error(`S3 download failed: ${response.status}`);
			return new Uint8Array(await response.arrayBuffer());
		},
		async delete(key) {
			const response = await request(url(key), { method: "DELETE" });
			if (!response.ok && response.status !== 404) throw new Error(`S3 delete failed: ${response.status}`);
		},
		async check() {
			const response = await request(base, { method: "HEAD" });
			if (!response.ok) throw new Error(`S3 bucket ${options.bucket} is not reachable: ${response.status}`);
		},
	};
}
