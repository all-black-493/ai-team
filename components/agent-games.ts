import { AGENT_WIDTH } from "@/components/pixel-agent"
import type { AgentAction } from "@/lib/pixel-agent"

export type Point = { x: number; y: number }

// Something a character does on its own or with others, for a while. A
// `goal` takes it somewhere other than its place on the composer, and a
// `cover` is the element it hides behind, drawn over it.
export type Behavior = {
  start: number
  until: number
  offset?: number
  face?: 1 | -1
  goal?: (time: number) => Point | null
  speed?: number
  moving?: AgentAction
  cover?: (time: number) => DOMRect | null
  top?: boolean
  act: (elapsed: number) => AgentAction
}

export type Shared = {
  positions: Map<string, Point>
  behaviors: Map<string, Behavior>
  cursor: Point | null
  typingUntil: number
  dragging: number
  listening: boolean
  mic: Point | null
}

export type Player = { id: string; slot: number }
export type Catch = { players: [string, string]; start: number; until: number }

export const SLOT = 64
export const PASS = 1100
const HIDDEN = 22
const HEAD = 40

export function floorRect() {
  return (
    document
      .querySelector<HTMLElement>("[data-agent-floor]")
      ?.getBoundingClientRect() ?? null
  )
}

export function floorSpot(slot: number, offset: number): Point | null {
  const rect = floorRect()
  if (!rect) return null
  const x = rect.right - 52 - slot * SLOT + offset
  return { x: Math.max(rect.left + AGENT_WIDTH / 2, x), y: rect.top + 2 }
}

const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)]
const between = (low: number, high: number) =>
  low + Math.random() * (high - low)
const shuffle = <T>(list: T[]) =>
  list
    .map((item) => ({ item, key: Math.random() }))
    .toSorted((a, b) => a.key - b.key)
    .map(({ item }) => item)

const lane = () => {
  const rect = floorRect()
  return rect
    ? { left: rect.left + 30, right: rect.right - 40, y: rect.top + 2 }
    : null
}

// A place to hide: behind an element's top edge, head peeking over it.
type Hideout = {
  rect: () => DOMRect | null
  hide: () => Point | null
  seek: () => Point | null
  pop: () => Point | null
}

function hideout(element: HTMLElement, share: number): Hideout {
  const rect = () =>
    element.isConnected ? element.getBoundingClientRect() : null
  const x = (box: DOMRect) =>
    box.left + 20 + share * Math.max(box.width - 40, 0)
  return {
    rect,
    hide: () => {
      const box = rect()
      return box && { x: x(box), y: box.top + HIDDEN }
    },
    seek: () => {
      const box = rect()
      if (!box) return null
      const at = x(box)
      return { x: at + (at > window.innerWidth - 120 ? -34 : 34), y: box.top }
    },
    pop: () => {
      const box = rect()
      return box && { x: x(box), y: box.top }
    },
  }
}

function hideouts(count: number) {
  const floor = document.querySelector<HTMLElement>("[data-agent-floor]")
  const floorBox = floor?.getBoundingClientRect()
  if (!floor || !floorBox) return []
  const covers = [
    ...document.querySelectorAll<HTMLElement>("[data-agent-cover]"),
  ].filter((element) => {
    const box = element.getBoundingClientRect()
    return box.width >= 44 && box.top > 120 && box.top < floorBox.top - 70
  })
  const places = shuffle(covers)
    .slice(0, count)
    .map((element) => hideout(element, Math.random()))
  const shares = shuffle([0.05, 0.25, 0.45, 0.65])
  while (places.length < count) {
    places.push(hideout(floor, shares[places.length % shares.length]))
  }
  return shuffle(places)
}

export function hideAndSeek(players: Player[], now: number, shared: Shared) {
  const [seeker, ...hiders] = shuffle(players)
  const places = hideouts(hiders.length)
  if (places.length < hiders.length) return
  const spot = new Map(hiders.map((hider, index) => [hider.id, places[index]]))
  const order = shuffle(hiders.map((hider) => hider.id))
  const found = new Map<string, number>()
  const arrived = new Map<string, number>()
  const counting = 3600
  const behaviors: Behavior[] = []
  let done = 0
  const finish = (time: number) => {
    if (done) return
    done = time
    for (const behavior of behaviors) behavior.until = time + 2600
  }

  const seeking: Behavior = {
    start: now,
    until: now + 45_000,
    speed: 170,
    goal: (time) => {
      if (time - now < counting) return null
      const next = order.find((id) => !found.has(id))
      if (!next) {
        finish(time)
        return null
      }
      const target = spot.get(next)!.seek()
      const at = shared.positions.get(seeker.id)
      if (!target) {
        found.set(next, time)
        return null
      }
      if (at && Math.hypot(at.x - target.x, at.y - target.y) < 5) {
        if (!arrived.has(next)) arrived.set(next, time)
        if (time - arrived.get(next)! > 700) found.set(next, time)
      }
      return target
    },
    act: (elapsed) =>
      elapsed < counting ? "count" : done ? "celebrate" : "search",
  }
  shared.behaviors.set(seeker.id, seeking)
  behaviors.push(seeking)

  for (const hider of hiders) {
    const place = spot.get(hider.id)!
    const hiding: Behavior = {
      start: now,
      until: now + 45_000,
      speed: 280,
      goal: (time) => {
        const when = found.get(hider.id)
        if (when === undefined) return place.hide()
        return time - when < 1500 ? place.pop() : null
      },
      cover: () => (found.has(hider.id) ? null : place.rect()),
      act: (elapsed) => {
        const when = found.get(hider.id)
        if (when === undefined) return "peek"
        return now + elapsed - when < 1500 ? "laugh" : "idle"
      },
    }
    shared.behaviors.set(hider.id, hiding)
    behaviors.push(hiding)
  }
}

export function tag(players: Player[], now: number, shared: Shared) {
  let it = pick(players).id
  let since = now
  const plans = new Map<string, { x: number; at: number }>()
  const until = now + 15_000
  for (const player of players) {
    shared.behaviors.set(player.id, {
      start: now,
      until,
      speed: 230,
      goal: (time) => {
        const path = lane()
        if (!path) return null
        const me = shared.positions.get(player.id)
        if (player.id === it) {
          if (time - since < 800) return me ?? null
          let nearest: { id: string; at: Point } | null = null
          for (const other of players) {
            const at = shared.positions.get(other.id)
            if (other.id === it || !at || !me) continue
            if (
              !nearest ||
              Math.abs(at.x - me.x) < Math.abs(nearest.at.x - me.x)
            ) {
              nearest = { id: other.id, at }
            }
          }
          if (!nearest || !me) return null
          if (Math.abs(nearest.at.x - me.x) < 18) {
            it = nearest.id
            since = time
            return me
          }
          return { x: nearest.at.x, y: path.y }
        }
        const chaser = shared.positions.get(it)
        const plan = plans.get(player.id)
        if (
          !plan ||
          time - plan.at > 1700 ||
          (me && Math.abs(me.x - plan.x) < 6)
        ) {
          const middle = (path.left + path.right) / 2
          const x =
            chaser && me && chaser.x < me.x
              ? between(Math.max(me.x, middle), path.right)
              : between(path.left, Math.min(me?.x ?? middle, middle))
          plans.set(player.id, { x, at: time })
        }
        return { x: plans.get(player.id)!.x, y: path.y }
      },
      act: (elapsed) =>
        player.id === it && now + elapsed - since < 800 ? "alert" : "laugh",
    })
  }
}

export function race(players: Player[], now: number, shared: Shared) {
  const lineUp = 1600
  const go = 2800
  const turned = new Set<string>()
  const finished: string[] = []
  const behaviors: Behavior[] = []
  for (const [index, player] of players.entries()) {
    const behavior: Behavior = {
      start: now,
      until: now + 22_000,
      speed: between(230, 330),
      goal: (time) => {
        const path = lane()
        if (!path) return null
        const me = shared.positions.get(player.id)
        if (time - now < go) return { x: path.right - index * 4, y: path.y }
        const place = finished.indexOf(player.id)
        if (place !== -1) return { x: path.right - place * 34, y: path.y }
        if (!turned.has(player.id)) {
          if (me && me.x <= path.left + 4) turned.add(player.id)
          return { x: path.left, y: path.y }
        }
        if (me && me.x >= path.right - 4) {
          finished.push(player.id)
          if (finished.length === players.length) {
            for (const each of behaviors) each.until = time + 2400
          }
        }
        return { x: path.right, y: path.y }
      },
      act: (elapsed) => {
        if (elapsed < lineUp) return "idle"
        if (elapsed < go) return "alert"
        const place = finished.indexOf(player.id)
        if (place === 0) return "celebrate"
        return place > 0 ? "clap" : "idle"
      },
    }
    shared.behaviors.set(player.id, behavior)
    behaviors.push(behavior)
  }
}

export function conga(players: Player[], now: number, shared: Shared) {
  const until = now + 11_000
  const phase = (time: number) => (time - now) / 1700
  for (const [index, player] of players.entries()) {
    shared.behaviors.set(player.id, {
      start: now,
      until,
      speed: index === 0 ? 120 : 180,
      moving: "dance",
      goal: (time) => {
        const path = lane()
        if (!path) return null
        if (index === 0) {
          const width = path.right - path.left - 60
          return {
            x: path.left + 30 + (0.5 - 0.5 * Math.cos(phase(time))) * width,
            y: path.y,
          }
        }
        const ahead = shared.positions.get(players[index - 1].id)
        if (!ahead) return null
        const heading = Math.sin(phase(time)) >= 0 ? 1 : -1
        return { x: ahead.x - 36 * heading, y: path.y }
      },
      act: () => "dance",
    })
  }
}

export function rockPaperScissors(
  [right, left]: [string, string],
  now: number,
  shared: Shared
) {
  const signs = ["rock", "paper", "scissors"] as const
  const chosen = [pick([...signs]), pick([...signs])]
  const beats = (a: string, b: string) =>
    (a === "rock" && b === "scissors") ||
    (a === "paper" && b === "rock") ||
    (a === "scissors" && b === "paper")
  const outcome = (side: number): AgentAction => {
    const [mine, theirs] = side === 0 ? chosen : [chosen[1], chosen[0]]
    if (mine === theirs) return "laugh"
    return beats(mine, theirs) ? "celebrate" : "fail"
  }
  for (const [side, id] of [right, left].entries()) {
    shared.behaviors.set(id, {
      start: now,
      until: now + 5600,
      offset: side === 0 ? -10 : 10,
      face: side === 0 ? -1 : 1,
      act: (elapsed) =>
        elapsed < 2000 ? "rps" : elapsed < 3800 ? chosen[side] : outcome(side),
    })
  }
}

export function totem(
  [bottom, climber]: [string, string],
  now: number,
  shared: Shared
) {
  let up = false
  shared.behaviors.set(bottom, {
    start: now,
    until: now + 8000,
    face: -1,
    act: () => (up ? "strain" : "idle"),
  })
  shared.behaviors.set(climber, {
    start: now,
    until: now + 8000,
    speed: 110,
    top: true,
    goal: (time) => {
      if (time - now > 6500) {
        up = false
        return null
      }
      const base = shared.positions.get(bottom)
      const me = shared.positions.get(climber)
      if (!base) return null
      const target = { x: base.x, y: base.y - HEAD }
      if (me && Math.hypot(me.x - target.x, me.y - target.y) < 3) up = true
      return target
    },
    act: (elapsed) => (elapsed > 6500 ? "laugh" : "balance"),
  })
}

export function peekaboo(id: string, now: number, shared: Shared) {
  const start = shared.positions.get(id)
  if (!start) return
  const ducked = 2400
  shared.behaviors.set(id, {
    start: now,
    until: now + 3800,
    speed: 90,
    moving: "peek",
    goal: (time) => {
      const rect = floorRect()
      if (!rect || time - now > ducked) return null
      return { x: start.x, y: rect.top + HIDDEN }
    },
    cover: (time) => (time - now < ducked ? floorRect() : null),
    act: (elapsed) => (elapsed < ducked ? "peek" : "laugh"),
  })
}

export function chat(
  [right, left]: [string, string],
  now: number,
  shared: Shared
) {
  for (const [side, id] of [right, left].entries()) {
    shared.behaviors.set(id, {
      start: now,
      until: now + 7200,
      offset: side === 0 ? -10 : 10,
      face: side === 0 ? -1 : 1,
      act: (elapsed) =>
        Math.floor(elapsed / 1800) % 2 === side ? "chat" : "idle",
    })
  }
}

export function playCatch(
  [right, left]: [string, string],
  now: number,
  shared: Shared
): Catch {
  const start = now + 800
  const until = start + PASS * 7
  for (const [side, id] of [right, left].entries()) {
    shared.behaviors.set(id, {
      start,
      until,
      offset: side === 0 ? 16 : -16,
      face: side === 0 ? -1 : 1,
      act: (elapsed) =>
        Math.floor(elapsed / PASS) % 2 === side && elapsed % PASS < 380
          ? "kick"
          : "idle",
    })
  }
  return { players: [right, left], start, until }
}

export const highFiveAct = (elapsed: number): AgentAction =>
  elapsed < 500 ? "idle" : elapsed < 1800 ? "highfive" : "laugh"

export function highFive(
  [right, left]: [string, string],
  now: number,
  shared: Shared
) {
  for (const [side, id] of [right, left].entries()) {
    shared.behaviors.set(id, {
      start: now,
      until: now + 2600,
      offset: side === 0 ? -18 : 18,
      face: side === 0 ? -1 : 1,
      act: highFiveAct,
    })
  }
}

export function party(players: Player[], now: number, shared: Shared) {
  for (const player of players) {
    shared.behaviors.set(player.id, {
      start: now,
      until: now + 4200,
      offset: Math.round((Math.random() - 0.5) * 20),
      act: () => "dance",
    })
  }
}

const SOLO: [AgentAction | "wander", number][] = [
  ["look", 3400],
  ["yawn", 2200],
  ["sit", 9000],
  ["juggle", 5200],
  ["read", 6000],
  ["dance", 3200],
  ["wander", 6000],
]

export function solo(id: string, now: number, shared: Shared) {
  const [kind, duration] = pick(SOLO)
  shared.behaviors.set(id, {
    start: now,
    until: now + duration,
    offset: kind === "wander" ? Math.round((Math.random() - 0.5) * 120) : 0,
    act: () => (kind === "wander" ? "look" : kind),
  })
}
