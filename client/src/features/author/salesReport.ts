// The sales report of the cabinet: the chosen period and how its numbers are written.
import { CABINET_MESSAGES } from '@mataink/shared'

export interface Period {
  /** YYYY-MM-DD, or '' to let the server choose. */
  from: string
  to: string
}

/** Why this period cannot be asked for, or null. Days written as YYYY-MM-DD compare as texts. */
export const periodProblem = ({ from, to }: Period): string | null =>
  from && to && from > to ? CABINET_MESSAGES.periodOrder : null

const numbers = new Intl.NumberFormat('uk-UA')

/** «4 250». */
export const countLabel = (value: number): string => numbers.format(value)
/** «4 250 C». */
export const coinsLabel = (coins: number): string => `${numbers.format(coins)} C`
