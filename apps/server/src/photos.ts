import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import sharp from "sharp";
import { Fault, idOf, missing } from "./base.js";
import { first, type Db } from "./db.js";

const prefix = "data:image/jpeg;base64,";
const maxBytes = 80 * 1024;
const side = 256;
export const photoInput = z
  .string()
  .startsWith(prefix)
  .max(prefix.length + 4 * Math.ceil(maxBytes / 3))
  .nullable();

export async function preparePhoto(value: string | null) {
  if (value === null) return { photoId: null, bytes: null };
  const body = value.slice(prefix.length);
  const input = Buffer.from(body, "base64");
  // Buffer.from tolerates invalid characters and trailing bytes. Accept only canonical data URIs.
  if (
    !value.startsWith(prefix) ||
    input.length > maxBytes ||
    input.toString("base64") !== body ||
    input.length < 4 ||
    input.readUInt16BE(0) !== 0xffd8 ||
    input.readUInt16BE(input.length - 2) !== 0xffd9
  )
    throw new Fault("INVALID_PHOTO", "请上传不超过 80 KiB 的 JPEG 头像");
  try {
    const image = sharp(input, {
      limitInputPixels: side * side,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if (
      metadata.format !== "jpeg" ||
      metadata.width !== side ||
      metadata.height !== side
    )
      throw Error("Invalid JPEG dimensions");
    // Decode the entire image, apply orientation and use a fresh JPEG without EXIF, ICC or XMP.
    const bytes = await image.autoOrient().jpeg({ quality: 82 }).toBuffer();
    if (bytes.length > maxBytes) throw Error("Encoded image exceeds limit");
    return { photoId: randomUUID(), bytes };
  } catch {
    throw new Fault("INVALID_PHOTO", "请选择一张完整的 256 × 256 JPEG 头像");
  }
}

export function photoResponse(
  row: { photoId: string | null; photo: Uint8Array | null } | undefined,
) {
  if (!row?.photoId || !row.photo) throw missing();
  return {
    photoId: row.photoId,
    photo: prefix + Buffer.from(row.photo).toString("base64"),
  };
}

export function registerPhotos(app: FastifyInstance, db: Db) {
  app.get("/api/me/photo", async (req) =>
    photoResponse(
      await first(
        db,
        sql`SELECT photo_id AS "photoId",photo FROM accounts WHERE id=${req.userId}`,
      ),
    ),
  );
  app.get("/api/members/:id/photo", async (req) =>
    photoResponse(
      await first(
        db,
        sql`SELECT photo_id AS "photoId",photo FROM members WHERE id=${idOf(req.params)} AND owner=${req.userId}`,
      ),
    ),
  );
  app.put("/api/me/photo", async (req) => {
    const { photo } = z.object({ photo: photoInput }).strict().parse(req.body);
    const { photoId, bytes } = await preparePhoto(photo);
    const saved = await first(
      db,
      sql`UPDATE accounts SET photo_id=${photoId}, photo=${bytes}
        WHERE id=${req.userId} RETURNING photo_id AS "photoId"`,
    );
    if (!saved) throw missing();
    return saved;
  });
}
