import type { ProfileUpdateRequest, UserDto } from '@mataink/shared'
import { request } from './http.ts'
import { uploadForm } from './upload.ts'

// Every call answers with the user as it is now. The password change is in authApi.ts.
export const updateProfile = (body: ProfileUpdateRequest) => request<UserDto>('/api/profile', { method: 'PATCH', body })

export function uploadAvatar(file: File) {
  const form = new FormData()
  form.append('avatar', file)
  return uploadForm<UserDto>('/api/profile/avatar', { method: 'PUT', body: form })
}

export const removeAvatar = () => request<UserDto>('/api/profile/avatar', { method: 'DELETE' })
