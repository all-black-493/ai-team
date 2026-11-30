// When an automation runs, as a cron expression in the automation's time
// zone. The form offers a few shapes, and any five-field cron besides.
export const REPEATS = {
  hourly: "Every hour",
  daily: "Every day",
  weekdays: "Weekdays",
  weekly: "Every week",
  custom: "Custom",
} as const

export type Repeat = keyof typeof REPEATS

export const REPEAT_IDS = Object.keys(REPEATS) as Repeat[]

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]

export type ScheduleParts = {
  repeat: Repeat
  // "HH:MM"; only the minutes count for hourly.
  time: string
  day: number
}

export const DEFAULT_CRON = "0 9 * * 1-5"

const pad = (value: number) => String(value).padStart(2, "0")

export function cronOf({ repeat, time, day }: ScheduleParts) {
  const [hour = 9, minute = 0] = time.split(":").map(Number)
  switch (repeat) {
    case "hourly":
      return `${minute} * * * *`
    case "daily":
      return `${minute} ${hour} * * *`
    case "weekdays":
      return `${minute} ${hour} * * 1-5`
    case "weekly":
      return `${minute} ${hour} * * ${day}`
    case "custom":
      return DEFAULT_CRON
  }
}

export function partsOf(cron: string): ScheduleParts {
  const fields = cron.trim().split(/\s+/)
  const [minute, hour, dom, month, dow] = fields
  const number = (value: string | undefined, max: number) =>
    value !== undefined && /^\d+$/.test(value) && Number(value) <= max
      ? Number(value)
      : undefined
  const m = number(minute, 59)
  const h = number(hour, 23)
  const custom = { repeat: "custom" as const, time: "09:00", day: 1 }
  if (fields.length !== 5 || m === undefined || dom !== "*" || month !== "*") {
    return custom
  }
  if (hour === "*" && dow === "*") {
    return { repeat: "hourly", time: `00:${pad(m)}`, day: 1 }
  }
  if (h === undefined) return custom
  const time = `${pad(h)}:${pad(m)}`
  if (dow === "*") return { repeat: "daily", time, day: 1 }
  if (dow === "1-5") return { repeat: "weekdays", time, day: 1 }
  const day = number(dow, 7)
  if (day !== undefined) return { repeat: "weekly", time, day: day % 7 }
  return custom
}

export function describeSchedule(cron: string) {
  const { repeat, time, day } = partsOf(cron)
  switch (repeat) {
    case "hourly":
      return `Every hour at :${time.slice(3)}`
    case "daily":
      return `Every day at ${time}`
    case "weekdays":
      return `Weekdays at ${time}`
    case "weekly":
      return `${WEEKDAYS[day]}s at ${time}`
    case "custom":
      return cron.trim()
  }
}

const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
]

function validField(field: string, [min, max]: [number, number]) {
  return field.split(",").every((part) => {
    const match = part.match(/^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/)
    if (!match) return false
    const [, , from, to, step] = match
    const inRange = (value: string | undefined) =>
      value === undefined || (Number(value) >= min && Number(value) <= max)
    if (step !== undefined && Number(step) < 1) return false
    if (from !== undefined && to !== undefined && Number(from) > Number(to)) {
      return false
    }
    return inRange(from) && inRange(to)
  })
}

export function isCron(value: string) {
  const fields = value.trim().split(/\s+/)
  return (
    fields.length === 5 &&
    fields.every((field, index) => validField(field, RANGES[index]))
  )
}

export function isTimezone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value })
    return true
  } catch {
    return false
  }
}
