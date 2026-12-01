// Initial nickname of a new account, built from the part of the e-mail before "@" (ТЗ 4.1.2-01).
import { randomInt } from 'node:crypto'

const MIN_LENGTH = 3
const MAX_LENGTH = 30
const FALLBACK_BASE = 'user'
const LAST_NUMBERED_SUFFIX = 20
const RANDOM_CANDIDATES = 5

// Everything except Latin and Ukrainian letters, digits, ".", "_" and "-".
const DISALLOWED = /[^A-Za-z0-9._\-А-ЩЬЮЯЄІЇҐа-щьюяєіїґ]/gu

export type RandomDigits = (count: number) => string

const secureRandomDigits: RandomDigits = (count) => String(randomInt(10 ** count)).padStart(count, '0')

const withSuffix = (base: string, suffix: string): string => base.slice(0, MAX_LENGTH - suffix.length) + suffix

/**
 * Nicknames to try in order, a bounded list: the cleaned name, then name2..name20, then the name with random digits.
 * A name shorter than 3 characters is padded with 4 random digits ("ab4821"; nothing left gives "user4821").
 */
export function* nicknameCandidates(
  emailLocalPart: string,
  randomDigits: RandomDigits = secureRandomDigits,
): Generator<string> {
  const cleaned = emailLocalPart.normalize('NFC').replace(DISALLOWED, '').slice(0, MAX_LENGTH)
  const base = cleaned.length >= MIN_LENGTH ? cleaned : (cleaned || FALLBACK_BASE) + randomDigits(4)

  yield base
  for (let n = 2; n <= LAST_NUMBERED_SUFFIX; n += 1) {
    yield withSuffix(base, String(n))
  }
  for (let attempt = 0; attempt < RANDOM_CANDIDATES; attempt += 1) {
    yield withSuffix(base, randomDigits(6))
  }
}
