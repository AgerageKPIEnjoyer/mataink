import { describe, expect, it } from 'vitest'
import { CABINET_MESSAGES } from '@mataink/shared'
import { cabinetTabPath, parseTab } from './cabinetTabs.ts'
import { canAddLink, checkProfile, profileValues } from './profileForm.ts'
import { coinsLabel, periodProblem } from './salesReport.ts'

describe('the sections of the cabinet', () => {
  it('are chosen by the address, with «Мої комікси» for anything unknown', () => {
    expect(['stats', 'finance', 'profile', 'comics', 'x', null].map(parseTab)).toEqual([
      'stats',
      'finance',
      'profile',
      'comics',
      'comics',
      'comics',
    ])
    expect(cabinetTabPath('comics')).toBe('/author')
    expect(cabinetTabPath('finance')).toBe('/author?tab=finance')
  })
})

describe('the period of the sales report', () => {
  it('is refused only when it ends before it begins', () => {
    expect(periodProblem({ from: '2026-05-02', to: '2026-05-01' })).toBe(CABINET_MESSAGES.periodOrder)
    expect(periodProblem({ from: '2026-05-01', to: '2026-05-01' })).toBeNull()
    expect(periodProblem({ from: '', to: '2026-05-01' })).toBeNull()
    expect(periodProblem({ from: '2026-05-01', to: '' })).toBeNull()
  })

  it('writes sums in coins', () => {
    // The thousands separator of uk-UA is a no-break space.
    expect(coinsLabel(4250).replace(/\s/g, ' ')).toBe('4 250 C')
    expect(coinsLabel(0)).toBe('0 C')
  })
})

describe('the form of the public profile', () => {
  const rows = (links: string[]) => profileValues({ bio: '', socialLinks: links }).links

  it('shows two rows of links at least, and allows five', () => {
    expect(rows([])).toEqual(['', ''])
    expect(rows(['https://a.example/'])).toEqual(['https://a.example/', ''])
    expect(rows(['https://a.example/', 'https://b.example/', 'https://c.example/'])).toHaveLength(3)
    expect(canAddLink({ bio: '', links: ['', '', '', ''] })).toBe(true)
    expect(canAddLink({ bio: '', links: ['', '', '', '', ''] })).toBe(false)
  })

  it('accepts empty rows and http(s) addresses', () => {
    const values = { bio: 'Про мене', links: ['', ' https://a.example/me '] }
    expect(checkProfile(values)).toEqual({ ok: true, input: { bio: 'Про мене', socialLinks: values.links } })
  })

  it('points at the row with a wrong address', () => {
    const result = checkProfile({ bio: '', links: ['https://a.example', 'javascript:alert(1)'] })

    expect(result).toEqual({ ok: false, errors: { rows: [undefined, CABINET_MESSAGES.linkInvalid] } })
  })

  it('reports a text and links that are too long', () => {
    const result = checkProfile({ bio: 'а'.repeat(1001), links: [`https://a.example/${'b'.repeat(500)}`] })

    expect(result).toEqual({
      ok: false,
      errors: { bio: CABINET_MESSAGES.bioTooLong, socialLinks: CABINET_MESSAGES.linksTooLong },
    })
  })
})
