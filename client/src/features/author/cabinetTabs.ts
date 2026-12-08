// The sections of the author cabinet (screen 4.17), shown one at a time.

export const CABINET_TABS = [
  { id: 'comics', label: 'Мої комікси' },
  { id: 'stats', label: 'Статистика' },
  { id: 'finance', label: 'Фінанси' },
  { id: 'profile', label: 'Публічний профіль' },
] as const

export type CabinetTab = (typeof CABINET_TABS)[number]['id']

/** The section named by "?tab=…" of the address; the first one for anything else. */
export const parseTab = (value: string | null): CabinetTab => CABINET_TABS.find((tab) => tab.id === value)?.id ?? 'comics'

export const cabinetTabPath = (tab: CabinetTab): string => (tab === 'comics' ? '/author' : `/author?tab=${tab}`)
