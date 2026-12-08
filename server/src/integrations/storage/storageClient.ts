import { DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { StorageConfig } from '../../config/storage.js'

// ТЗ 4.2.2-03: signed links are valid for at most 15 minutes.
export const MAX_PRESIGN_TTL_SECONDS = 15 * 60

// The S3 limit of one DeleteObjects request.
const DELETE_BATCH_SIZE = 1000

export interface StorageClient {
  putObject(key: string, body: Uint8Array, contentType: string): Promise<void>
  getObject(key: string): Promise<Uint8Array>
  deleteObject(key: string): Promise<void>
  /** Removes many objects (in batches). Missing keys are not an error; a key the service refused to delete is. */
  deleteObjects(keys: string[]): Promise<void>
  /**
   * With a fixed signingDate the link is the same on every call, which lets browsers cache the object;
   * the link then expires expiresInSeconds after that date, not after the call.
   */
  presignGetUrl(key: string, expiresInSeconds?: number, signingDate?: Date): Promise<string>
  /** The uploader must send exactly this Content-Type. Size and file content are NOT restricted by the URL. */
  presignPutUrl(key: string, contentType: string, expiresInSeconds?: number): Promise<string>
  destroy(): void
}

function assertTtl(seconds: number): void {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_PRESIGN_TTL_SECONDS) {
    throw new RangeError(`Presigned URL lifetime must be 1..${MAX_PRESIGN_TTL_SECONDS} seconds`)
  }
}

export function createS3Client(config: StorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    // With the SDK default (WHEN_SUPPORTED) a presigned PUT URL carries the CRC32 of an empty body,
    // so a real upload through it does not match.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
}

export function createStorageClient(config: StorageConfig): StorageClient {
  const s3 = createS3Client(config)
  // The signature of a link covers its host, so links are signed for the address the browser will use. Signing is local
  // arithmetic: this client never opens a connection.
  const signer = createS3Client({ ...config, endpoint: config.publicEndpoint })
  const Bucket = config.bucket

  return {
    async putObject(key, body, contentType) {
      await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }))
    },

    async getObject(key) {
      const result = await s3.send(new GetObjectCommand({ Bucket, Key: key }))
      if (!result.Body) {
        throw new Error('Storage returned an object without a body')
      }
      return result.Body.transformToByteArray()
    },

    async deleteObject(key) {
      await s3.send(new DeleteObjectCommand({ Bucket, Key: key }))
    },

    async deleteObjects(keys) {
      for (let start = 0; start < keys.length; start += DELETE_BATCH_SIZE) {
        const batch = keys.slice(start, start + DELETE_BATCH_SIZE)
        const result = await s3.send(
          new DeleteObjectsCommand({ Bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
        )
        // Quiet mode lists only the failures.
        if (result.Errors && result.Errors.length > 0) {
          throw new Error(`Storage refused to delete ${result.Errors.length} of ${batch.length} objects`)
        }
      }
    },

    async presignGetUrl(key, expiresInSeconds = MAX_PRESIGN_TTL_SECONDS, signingDate) {
      assertTtl(expiresInSeconds)
      return getSignedUrl(signer, new GetObjectCommand({ Bucket, Key: key }), {
        expiresIn: expiresInSeconds,
        signingDate,
      })
    },

    async presignPutUrl(key, contentType, expiresInSeconds = MAX_PRESIGN_TTL_SECONDS) {
      assertTtl(expiresInSeconds)
      return getSignedUrl(signer, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }), {
        expiresIn: expiresInSeconds,
        // Without this the Content-Type is not part of the signature and the uploader could send any type.
        signableHeaders: new Set(['content-type']),
      })
    },

    destroy() {
      s3.destroy()
      signer.destroy()
    },
  }
}
