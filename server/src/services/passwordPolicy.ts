// The numbers that the login and the profile settings share (ТЗ 4.1.1-02, 4.2.2-01).

// Must match COST in scripts/hash-password.mjs.
export const BCRYPT_COST = 12
export const MAX_LOGIN_ATTEMPTS = 5
export const LOCK_SECONDS = 15 * 60
