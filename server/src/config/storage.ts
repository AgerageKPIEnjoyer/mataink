export interface StorageConfig {
  endpoint: string
  /** The address signed links point to, as the browser reaches the storage. Used for signing only. */
  publicEndpoint: string
  region: string
  accessKey: string
  secretKey: string
  bucket: string
  forcePathStyle: boolean
}

// Every value except S3_PUBLIC_ENDPOINT is required: there are no built-in fallbacks.
// Error messages name the variable, never its value.
export function loadStorageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const required = (name: string): string => {
    const value = env[name]?.trim()
    if (!value) {
      throw new Error(`${name} is required`)
    }
    return value
  }

  const forcePathStyle = required('S3_FORCE_PATH_STYLE')
  if (forcePathStyle !== 'true' && forcePathStyle !== 'false') {
    throw new Error('S3_FORCE_PATH_STYLE must be "true" or "false"')
  }

  const endpoint = required('S3_ENDPOINT')
  return {
    endpoint,
    // Needed only when the API and the browser reach the storage at different addresses (Docker Compose).
    publicEndpoint: env.S3_PUBLIC_ENDPOINT?.trim() || endpoint,
    region: required('S3_REGION'),
    accessKey: required('S3_ACCESS_KEY'),
    secretKey: required('S3_SECRET_KEY'),
    bucket: required('S3_BUCKET'),
    forcePathStyle: forcePathStyle === 'true',
  }
}
