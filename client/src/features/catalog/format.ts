/** A view counter for people: 999, 1,5 тис., 1,2 млн. */
export function formatViews(count: number): string {
  const short = (value: number) => value.toFixed(1).replace('.', ',')
  if (count >= 1_000_000) return `${short(count / 1_000_000)} млн`
  if (count >= 1_000) return `${short(count / 1_000)} тис.`
  return String(count)
}

/** «17 лист. 2025». The time zone can be fixed (tests); by default it is the reader's own. */
export function formatDate(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: 'short', year: 'numeric', timeZone })
    .format(new Date(iso))
    .replace(/\s*р\.$/, '')
}

/** 4.6 for the badge on a cover and the rating line. */
export const formatRating = (rating: number): string => rating.toFixed(1)

/** Ukrainian plural form: 1 епізод, 2 епізоди, 5 епізодів. */
export function pluralize(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100
  const last = count % 10
  if (lastTwo >= 11 && lastTwo <= 14) return many
  if (last === 1) return one
  if (last >= 2 && last <= 4) return few
  return many
}
