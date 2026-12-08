// Makes sure the bucket for the images exists. The docker compose service "init" runs this once before the API starts.
// Configured by the same S3_* variables as the API; uses only the plain S3 API.
import process from 'node:process'
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'

function required(name) {
  const value = process.env[name]?.trim()
  if (!value) {
    console.error(`${name} is required`)
    process.exit(1)
  }
  return value
}

const bucket = required('S3_BUCKET')
const s3 = new S3Client({
  endpoint: required('S3_ENDPOINT'),
  region: required('S3_REGION'),
  forcePathStyle: required('S3_FORCE_PATH_STYLE') === 'true',
  credentials: { accessKeyId: required('S3_ACCESS_KEY'), secretAccessKey: required('S3_SECRET_KEY') },
})

try {
  await s3.send(new HeadBucketCommand({ Bucket: bucket }))
  console.log(`Bucket "${bucket}" exists`)
} catch (error) {
  if (error?.name !== 'NotFound' && error?.$metadata?.httpStatusCode !== 404) {
    console.error(`ensure-bucket failed: ${error.name}: ${error.message}`)
    process.exit(1)
  }
  await s3.send(new CreateBucketCommand({ Bucket: bucket }))
  console.log(`Created bucket "${bucket}"`)
} finally {
  s3.destroy()
}
