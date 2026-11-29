export interface StorageConfig {
  endpoint: string
  region: string
  accessKey: string
  secretKey: string
  bucket: string
  forcePathStyle: boolean
}

// Every value is required: there are no built-in fallbacks. Error messages name the variable, never its value.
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

  return {
    endpoint: required('S3_ENDPOINT'),
    region: required('S3_REGION'),
    accessKey: required('S3_ACCESS_KEY'),
    secretKey: required('S3_SECRET_KEY'),
    bucket: required('S3_BUCKET'),
    forcePathStyle: forcePathStyle === 'true',
  }
}
