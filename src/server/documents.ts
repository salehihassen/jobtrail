import type { Kysely } from "kysely";
import { z } from "zod";
import { documentKinds } from "#/lib/domain";
import { NotFoundError } from "./applications";
import type { Database, DocumentRow } from "./db/schema";
import type { Bytes, Storage } from "./storage";

type DB = Kysely<Database>;

// Files people attach: what they actually sent. PDFs, Word and text files,
// and images (screenshots of a confirmation page, for example).
export const allowedTypes = new Map([
	["application/pdf", "pdf"],
	["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
	["application/msword", "doc"],
	["text/plain", "txt"],
	["text/markdown", "md"],
	["image/png", "png"],
	["image/jpeg", "jpg"],
	["image/webp", "webp"],
]);

const uploadInput = z.object({
	applicationId: z.string().nullish(),
	kind: z.enum(documentKinds).default("resume"),
	filename: z.string().trim().min(1).max(255),
	contentType: z.string(),
});

function toDocument(row: DocumentRow) {
	return {
		id: row.id,
		applicationId: row.application_id,
		kind: row.kind,
		filename: row.filename,
		contentType: row.content_type,
		size: Number(row.size),
		createdAt: row.created_at,
	};
}
export type DocumentInfo = ReturnType<typeof toDocument>;

export class UploadError extends Error {}

export async function uploadDocument(
	db: DB,
	storage: Storage,
	userId: string,
	input: z.input<typeof uploadInput>,
	body: Bytes,
	maxBytes: number,
): Promise<DocumentInfo> {
	const data = uploadInput.parse(input);
	const contentType = data.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
	if (!allowedTypes.has(contentType)) {
		throw new UploadError("Upload a PDF, Word document, text file or image.");
	}
	if (body.byteLength === 0) throw new UploadError("The file is empty.");
	if (body.byteLength > maxBytes) {
		throw new UploadError(`Files can be up to ${Math.floor(maxBytes / 1024 / 1024)} MB.`);
	}
	if (data.applicationId) {
		const owned = await db
			.selectFrom("application")
			.select("id")
			.where("id", "=", data.applicationId)
			.where("user_id", "=", userId)
			.executeTakeFirst();
		if (!owned) throw new NotFoundError();
	}
	const id = crypto.randomUUID();
	const key = `${userId}/${id}.${allowedTypes.get(contentType)}`;
	await storage.put(key, body, contentType);
	const row = {
		id,
		user_id: userId,
		application_id: data.applicationId ?? null,
		kind: data.kind,
		filename: data.filename.replace(/[\\/\r\n"]/g, "_"),
		content_type: contentType,
		size: body.byteLength,
		storage_key: key,
		created_at: new Date().toISOString(),
	};
	try {
		await db.insertInto("document").values(row).execute();
	} catch (error) {
		await storage.delete(key).catch(() => {});
		throw error;
	}
	return toDocument(row);
}

export async function listDocuments(db: DB, userId: string, applicationId?: string): Promise<DocumentInfo[]> {
	let query = db.selectFrom("document").selectAll().where("user_id", "=", userId).orderBy("created_at", "desc");
	if (applicationId) query = query.where("application_id", "=", applicationId);
	return (await query.execute()).map(toDocument);
}

export async function readDocument(db: DB, storage: Storage, userId: string, id: string) {
	const row = await db
		.selectFrom("document")
		.selectAll()
		.where("id", "=", id)
		.where("user_id", "=", userId)
		.executeTakeFirst();
	if (!row) throw new NotFoundError("Document");
	const body = await storage.get(row.storage_key);
	if (!body) throw new NotFoundError("Document file");
	return { document: toDocument(row), body };
}

export async function deleteDocument(db: DB, storage: Storage, userId: string, id: string): Promise<void> {
	const row = await db
		.selectFrom("document")
		.select("storage_key")
		.where("id", "=", id)
		.where("user_id", "=", userId)
		.executeTakeFirst();
	if (!row) throw new NotFoundError("Document");
	await db.deleteFrom("document").where("id", "=", id).execute();
	await storage.delete(row.storage_key);
}
