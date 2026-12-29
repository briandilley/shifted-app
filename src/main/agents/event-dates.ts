/** The dates of a Calendar event that a connected agent gives. This module needs no Electron. */

/** True when the text is a real date in the form `2026-12-28`. */
export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

/** True when the text is a time with its offset, for example `2026-12-28T10:00:00+01:00`. */
export function isTime(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
    isDate(value.slice(0, 10)) &&
    !Number.isNaN(new Date(value).getTime())
  )
}

const compact = (iso: string): string => iso.replace(/[-:]|\.\d+/g, '')

/**
 * The `dates` value of a new event.
 *
 * @param start A date, or a time with its offset.
 * @param end The same form as `start`. A date is the last day of the event.
 * @returns The value, or `undefined` when the two do not make an event.
 */
export function eventDates(start: string, end: string): string | undefined {
  if (isDate(start) && isDate(end)) {
    if (end < start) return undefined
    // Calendar wants the day after the last day.
    const after = new Date(`${end}T00:00:00Z`)
    after.setUTCDate(after.getUTCDate() + 1)
    return `${compact(start)}/${compact(after.toISOString().slice(0, 10))}`
  }
  if (!isTime(start) || !isTime(end)) return undefined
  const from = new Date(start)
  const to = new Date(end)
  if (to < from) return undefined
  return `${compact(from.toISOString())}/${compact(to.toISOString())}`
}
