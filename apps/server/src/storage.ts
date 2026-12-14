import {
  S3Client,
  HeadObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Fault, type Config } from "./base.js";

export type Storage = ReturnType<typeof storage>;
export function storage(env: Config) {
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 2,
  });
  const Bucket = env.S3_BUCKET;
  const pending = (k: string) => "incoming/" + k;
  async function remove(key: string) {
    await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
  }
  async function head(key: string) {
    return client.send(new HeadObjectCommand({ Bucket, Key: key }));
  }
  return {
    upload(key: string, size: number) {
      return getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket,
          Key: pending(key),
          ContentLength: size,
          ContentType: "audio/mp4",
        }),
        { expiresIn: 900 },
      );
    },
    async verify(key: string, size: number, md5: string | null) {
      // Never hand out a write URL for a playable object. Staging writes cannot change committed audio.
      const info = await head(pending(key));
      if (
        info.ContentLength !== size ||
        !info.ETag ||
        (md5 && info.ETag.replace(/"/g, "").toLowerCase() !== md5)
      )
        throw new Fault("MISMATCH", "云端录音校验未通过，请重新上传", 409);
      await client.send(
        new CopyObjectCommand({
          Bucket,
          Key: key,
          CopySource: Bucket + "/" + pending(key),
          CopySourceIfMatch: info.ETag,
        }),
      );
      const committed = await head(key);
      if (committed.ContentLength !== size || committed.ETag !== info.ETag)
        throw new Fault("INTEGRITY", "云端录音确认失败，请重试", 409);
      await remove(pending(key));
    },
    read(key: string, seconds = 300) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), {
        expiresIn: seconds,
      });
    },
    async clear(key: string) {
      await Promise.all([remove(key), remove(pending(key))]);
    },
    close() {
      client.destroy();
    },
  };
}
