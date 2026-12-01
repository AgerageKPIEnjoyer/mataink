// Checks db/init/02_reference_data.sql and 03_moderator.sql as applied to the test database.
import { readFileSync } from 'node:fs'
import bcrypt from 'bcrypt'
import { afterAll, describe, expect, it } from 'vitest'
import { createTestPool } from './testApp.js'

const pool = createTestPool()

afterAll(() => pool.end())

describe('reference data', () => {
  it('has the 8 genres of the handbook', async () => {
    const { rows } = await pool.query<{ name: string }>('SELECT name FROM genre ORDER BY id')

    expect(rows.map((row) => row.name)).toEqual([
      'Бойовик',
      'Супергерої',
      'Фентезі',
      'Пригоди',
      'Нуар',
      'Містика',
      'Наукова фантастика',
      'Романтика',
    ])
  })

  it('has the 3 coin packages', async () => {
    const { rows } = await pool.query('SELECT coins, price_uah, is_active FROM coin_package ORDER BY coins')

    expect(rows).toEqual([
      { coins: 100, price_uah: '50.00', is_active: true },
      { coins: 500, price_uah: '200.00', is_active: true },
      { coins: 1000, price_uah: '350.00', is_active: true },
    ])
  })
})

describe('service moderator', () => {
  it('is one moderator without an author profile and with an empty balance', async () => {
    const { rows } = await pool.query(
      `SELECT u.email, u.nickname, u.balance, a.user_id AS author_id
         FROM users u LEFT JOIN author_profile a ON a.user_id = u.id
        WHERE u.role = 'moderator'`,
    )

    expect(rows).toEqual([
      { email: 'moderator@mataink.local', nickname: 'Pedro', balance: 0, author_id: null },
    ])
  })

  it('has the password documented in README.md', async () => {
    const { rows } = await pool.query<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE role = 'moderator'",
    )
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')

    expect(readme).toContain('Moderator2026')
    expect(await bcrypt.compare('Moderator2026', rows[0]!.password_hash)).toBe(true)
  })

  it('cannot get an author profile', async () => {
    await expect(
      pool.query("INSERT INTO author_profile (user_id) SELECT id FROM users WHERE role = 'moderator'"),
    ).rejects.toMatchObject({ constraint: 'author_profile_user_role_fk' })
  })
})
