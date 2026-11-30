"use client"

import { useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { useRiveFile, type RiveFile } from "@rive-app/react-webgl2"

import {
  chat,
  conga,
  floorRect,
  floorSpot,
  hideAndSeek,
  highFive,
  party,
  PASS,
  peekaboo,
  playCatch,
  race,
  rockPaperScissors,
  solo,
  tag,
  totem,
  type Catch,
  type Player,
  type Point,
  type Shared,
} from "@/components/agent-games"
import { PLAY_EVENT, type AgentGame } from "@/components/agent-menu"
import {
  AGENT_FILE,
  AGENT_HEIGHT,
  AGENT_WIDTH,
  PixelAgent,
} from "@/components/pixel-agent"
import { lookOf, type AgentAction } from "@/lib/pixel-agent"

export type AgentTarget = "floor" | "message" | "approval" | "desktop"

export type StageActor = {
  id: string
  name: string
  seed: string
  action: AgentAction
  target: AgentTarget
}

const SPEED = 150
const RUNNING = 200
const CEILING = 64
const SLEEP_AFTER = 90_000
const GRAVITY = 1800

function lastOf(selector: string) {
  const all = document.querySelectorAll<HTMLElement>(selector)
  return all.item(all.length - 1) as HTMLElement | null
}

// Where a character stands for what it's doing: on the composer, on top of
// its answer, beside an approval it's waiting on, or on its desktop. A
// target out of view sends it back to the composer.
function spotFor(actor: StageActor, slot: number, offset: number) {
  const home = floorSpot(slot, offset)
  if (actor.target === "floor" || !home) return home
  const floorTop = home.y
  const selector =
    actor.target === "message"
      ? `[data-agent-message="${actor.id}"]`
      : actor.target === "approval"
        ? `[data-agent-message="${actor.id}"] [data-agent-approval]`
        : `[data-agent-desktop="${actor.id}"]`
  const element = lastOf(selector)
  if (!element) return home
  const rect = element.getBoundingClientRect()
  if (actor.target === "desktop") {
    return { x: rect.left + 40, y: rect.top + 2 }
  }
  const visible = rect.bottom > CEILING + 40 && rect.top < floorTop - 40
  if (!visible) return home
  const right = Math.min(rect.right, window.innerWidth) - AGENT_WIDTH / 2 - 4
  return {
    x: actor.target === "approval" ? right - 8 : right,
    y: Math.min(Math.max(rect.top + 4, CEILING + AGENT_HEIGHT), floorTop),
  }
}

// The part of a character an element in front of it hides, as a clip.
function clipBehind(at: Point, cover: DOMRect | null) {
  if (!cover) return ""
  const left = at.x - AGENT_WIDTH / 2
  const top = at.y - AGENT_HEIGHT
  const right = left + AGENT_WIDTH
  const bottom = at.y
  if (cover.top > bottom || cover.bottom < top) return ""
  if (cover.left > right || cover.right < left) return ""
  if (cover.top > top && cover.left <= at.x && cover.right >= at.x) {
    return `inset(0 0 ${Math.round(bottom - cover.top)}px 0)`
  }
  if (cover.left > left)
    return `inset(0 ${Math.round(right - cover.left)}px 0 0)`
  if (cover.right < right)
    return `inset(0 0 0 ${Math.round(cover.right - left)}px)`
  return "inset(100%)"
}

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]

function Walker({
  actor,
  slot,
  file,
  shared,
  drowsy,
  cheer,
  activeId,
  onPoke,
  onDragging,
}: {
  actor: StageActor
  slot: number
  file: RiveFile
  shared: RefObject<Shared>
  drowsy: boolean
  cheer: AgentAction | null
  activeId: string | undefined
  onPoke: () => void
  onDragging: (change: 1 | -1) => void
}) {
  const node = useRef<HTMLButtonElement>(null)
  const latest = useRef({ actor, cheer, drowsy, activeId })
  const position = useRef<Point | null>(null)
  const wander = useRef(0)
  const reaction = useRef<{ action: AgentAction; until: number } | null>(null)
  const hover = useRef(false)
  const press = useRef<Point | null>(null)
  const drag = useRef<{ dx: number; dy: number; pointer: Point } | null>(null)
  const fall = useRef<{ velocity: number; from: number } | null>(null)
  const dragged = useRef(false)
  const clicks = useRef<number[]>([])
  const [action, setAction] = useState<AgentAction>(actor.action)
  const [facing, setFacing] = useState<1 | -1>(-1)
  const look = useMemo(() => lookOf(actor.seed), [actor.seed])

  useEffect(() => {
    latest.current = { actor, cheer, drowsy, activeId }
  })

  useEffect(() => {
    let frame = 0
    let last = performance.now()
    let shown: AgentAction | null = null
    let faced: 1 | -1 = -1
    let heard = false
    const still = window.matchMedia("(prefers-reduced-motion: reduce)")
    const tick = (time: number) => {
      const elapsed = Math.min((time - last) / 1000, 0.1)
      last = time
      const { actor: current, cheer, drowsy, activeId } = latest.current
      const stage = shared.current
      const element = node.current
      const resting = current.target === "floor" && current.action === "idle"
      const listening = stage.listening && resting && stage.mic !== null
      const behavior = listening ? undefined : stage.behaviors.get(current.id)
      const acting =
        behavior !== undefined &&
        resting &&
        time >= behavior.start &&
        time < behavior.until
      const reacting =
        reaction.current !== null && time < reaction.current.until
      if (heard && !listening)
        reaction.current = { action: "smile", until: time + 1400 }
      heard = listening
      const offset = wander.current + (acting ? (behavior.offset ?? 0) : 0)
      const home = spotFor(current, slot, offset)
      const floor = floorRect()
      const spot =
        listening && stage.mic && floor
          ? {
              x: Math.max(stage.mic.x - 46 - slot * 46, floor.left + 30),
              y: floor.top + 2,
            }
          : acting && behavior.goal
            ? (behavior.goal(time) ?? home)
            : home
      const speed = acting ? (behavior.speed ?? SPEED) : SPEED
      let face: 1 | -1 | null = null
      let walking = false
      let next = position.current ?? spot

      if (drag.current) {
        next = {
          x: drag.current.pointer.x + drag.current.dx,
          y: drag.current.pointer.y + drag.current.dy,
        }
      } else if (fall.current && next && spot) {
        fall.current.velocity += GRAVITY * elapsed
        const y = next.y + fall.current.velocity * elapsed
        const ground = home?.y ?? spot.y
        if (still.matches || y >= ground) {
          const height = ground - fall.current.from
          reaction.current = {
            action: height > 220 ? "fail" : "laugh",
            until: time + (height > 220 ? 1800 : 1200),
          }
          fall.current = null
          next = { x: next.x, y: ground }
        } else {
          next = { x: next.x, y }
        }
      } else if (spot && next && !reacting && !cheer) {
        const dx = spot.x - next.x
        const dy = spot.y - next.y
        const distance = Math.hypot(dx, dy)
        const step = speed * elapsed
        const ride = distance < 24 && Math.abs(dx) < 4 && !acting
        walking = !still.matches && !ride && distance > step
        next = walking
          ? {
              x: next.x + (dx / distance) * step,
              y: next.y + (dy / distance) * step,
            }
          : spot
        if (walking && Math.abs(dx) > 1) face = dx > 0 ? 1 : -1
      }

      if (next && element) {
        position.current = next
        stage.positions.set(current.id, next)
        element.style.transform = `translate(${Math.round(next.x - AGENT_WIDTH / 2)}px, ${Math.round(next.y - AGENT_HEIGHT)}px)`
        element.style.clipPath =
          acting && behavior.cover && !drag.current
            ? clipBehind(next, behavior.cover(time))
            : ""
        element.style.zIndex = acting && behavior.top ? "2" : ""
        element.style.visibility = "visible"
      } else if (element) {
        element.style.visibility = "hidden"
      }

      let wanted: AgentAction
      if (drag.current || fall.current) wanted = "held"
      else if (reacting) wanted = reaction.current!.action
      else if (walking) {
        wanted =
          acting && behavior.moving
            ? behavior.moving
            : speed > RUNNING
              ? "run"
              : "walk"
      } else if (cheer) wanted = cheer
      else if (!resting) wanted = current.action
      else if (listening) {
        wanted = "listen"
        face = 1
      } else if (time < stage.typingUntil) wanted = "watch"
      else if (acting) {
        wanted = behavior.act(time - behavior.start)
        if (behavior.face) face = behavior.face
      } else if (hover.current) wanted = "smile"
      else if (drowsy) wanted = "sleep"
      else wanted = "idle"

      if (!walking && !face && resting && next && !acting) {
        const busyAt = activeId ? stage.positions.get(activeId) : undefined
        const cursor = stage.cursor
        const toward =
          busyAt && activeId !== current.id
            ? busyAt.x
            : cursor &&
                Math.abs(cursor.x - next.x) < 260 &&
                cursor.y > next.y - 320
              ? cursor.x
              : undefined
        if (toward !== undefined && Math.abs(toward - next.x) > 6) {
          face = toward > next.x ? 1 : -1
        }
      }
      if (wanted === "sleep") face = 1
      if (face && face !== faced) {
        faced = face
        setFacing(face)
      }
      if (wanted !== shown) {
        shown = wanted
        setAction(wanted)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [slot, shared])

  useEffect(() => {
    const timer = setInterval(
      () => {
        wander.current = Math.round((Math.random() - 0.5) * 36)
      },
      7000 + Math.random() * 7000
    )
    return () => clearInterval(timer)
  }, [])

  function react(next: AgentAction, ms: number) {
    reaction.current = { action: next, until: performance.now() + ms }
  }

  // One click waves, two jump for joy, a flurry tickles, and too many make
  // it dizzy.
  function onClick() {
    if (dragged.current) {
      dragged.current = false
      return
    }
    onPoke()
    const now = performance.now()
    clicks.current = [...clicks.current.filter((at) => now - at < 900), now]
    const count = clicks.current.length
    if (count >= 7) {
      clicks.current = []
      react("fail", 2000)
    } else if (count >= 4) react("laugh", 1500)
    else if (count === 2) react("celebrate", 1300)
    else react("wave", 1600)
  }

  return (
    <button
      ref={node}
      type="button"
      aria-label={actor.name}
      title={actor.name}
      onClick={onClick}
      onPointerEnter={() => {
        hover.current = true
      }}
      onPointerLeave={() => {
        hover.current = false
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        press.current = { x: event.clientX, y: event.clientY }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        const start = press.current
        if (!start) return
        const pointer = { x: event.clientX, y: event.clientY }
        if (!drag.current) {
          if (Math.hypot(pointer.x - start.x, pointer.y - start.y) < 6) return
          const at = position.current ?? pointer
          drag.current = {
            dx: at.x - pointer.x,
            dy: at.y - pointer.y,
            pointer,
          }
          fall.current = null
          reaction.current = null
          onDragging(1)
          onPoke()
        }
        drag.current.pointer = pointer
      }}
      onPointerUp={() => {
        press.current = null
        if (!drag.current) return
        drag.current = null
        dragged.current = true
        onDragging(-1)
        fall.current = { velocity: 0, from: position.current?.y ?? 0 }
      }}
      onPointerCancel={() => {
        press.current = null
        if (drag.current) onDragging(-1)
        drag.current = null
      }}
      className="pointer-events-auto invisible absolute top-0 left-0 cursor-grab touch-none rounded-sm focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
      style={{ width: AGENT_WIDTH, height: AGENT_HEIGHT }}
    >
      <PixelAgent file={file} look={look} action={action} facing={facing} />
    </button>
  )
}

function Ball({ game, shared }: { game: Catch; shared: RefObject<Shared> }) {
  const node = useRef<SVGSVGElement>(null)
  useEffect(() => {
    let frame = 0
    const tick = (time: number) => {
      const element = node.current
      const [right, left] = game.players.map((id) =>
        shared.current.positions.get(id)
      )
      if (element && right && left && time >= game.start) {
        const elapsed = time - game.start
        const [from, to] =
          Math.floor(elapsed / PASS) % 2 === 0 ? [right, left] : [left, right]
        const t = Math.min((elapsed % PASS) / (PASS * 0.8), 1)
        const x = from.x + (to.x - from.x) * t
        const y = from.y + (to.y - from.y) * t - Math.sin(Math.PI * t) * 34 - 6
        element.style.transform = `translate(${Math.round(x - 6)}px, ${Math.round(y - 6)}px)`
        element.style.visibility = "visible"
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [game, shared])
  return (
    <svg
      ref={node}
      aria-hidden
      width={12}
      height={12}
      viewBox="0 0 6 6"
      shapeRendering="crispEdges"
      className="invisible absolute top-0 left-0"
    >
      <path
        d="M2 0h2v1H2zM1 1h1v1H1zM4 1h1v1H4zM0 2h1v2H0zM5 2h1v2H5zM1 4h1v1H1zM4 4h1v1H4zM2 5h2v1H2z"
        fill="#2A2320"
      />
      <path d="M2 1h2v1H2zM1 2h1v2H1zM4 2h1v2H4zM2 4h2v1H2z" fill="#FFFFFF" />
      <path d="M2 2h2v2H2z" fill="#E0573C" />
    </svg>
  )
}

// The chat's bots as 8-bit characters walking the page. They wait on the
// composer, climb onto their answers while they write them, stand by an
// approval they're waiting on, clap when one of them finishes, and gather
// round to listen when the user dictates. When nothing's happening they
// play: hide and seek behind the page's parts, tag, races, a conga line,
// rock-paper-scissors, standing on each other's heads, catch, and peekaboo
// with the user. Hovered they smile, clicked they wave, and they can be
// picked up and dropped.
export function AgentStage({
  actors,
  busy,
  failed,
}: {
  actors: StageActor[]
  busy: boolean
  failed: boolean
}) {
  const { riveFile, status } = useRiveFile({ src: AGENT_FILE })
  const shared = useRef<Shared>({
    positions: new Map(),
    behaviors: new Map(),
    cursor: null,
    typingUntil: 0,
    dragging: 0,
    listening: false,
    mic: null,
  })
  const [drowsy, setDrowsy] = useState(false)
  const [poke, setPoke] = useState(0)
  const [game, setGame] = useState<Catch | null>(null)
  const [cheer, setCheer] = useState<{
    id: string
    action: AgentAction
  } | null>(null)
  const active = actors.find((actor) => actor.target !== "floor")?.id
  const lastActive = useRef<string | undefined>(undefined)
  const wasBusy = useRef(busy)
  const cast = useRef({ actors, busy, drowsy })
  const nextEvent = useRef(0)
  const highFiveOwed = useRef<{ id: string; until: number } | null>(null)

  useEffect(() => {
    cast.current = { actors, busy, drowsy }
  })

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      shared.current.cursor = { x: event.clientX, y: event.clientY }
    }
    const onType = (event: Event) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("[data-agent-floor]")) {
        shared.current.typingUntil = performance.now() + 1800
      }
    }
    const sense = setInterval(() => {
      const mic = document.querySelector<HTMLElement>("[data-agent-mic]")
      const listening = mic?.dataset.listening === "true"
      if (listening && !shared.current.listening) {
        shared.current.behaviors.clear()
        setGame(null)
        setDrowsy(false)
      }
      shared.current.listening = listening
      const rect = mic?.getBoundingClientRect()
      shared.current.mic = rect
        ? { x: rect.left + rect.width / 2, y: rect.top }
        : null
    }, 120)
    window.addEventListener("pointermove", onMove)
    document.addEventListener("input", onType)
    return () => {
      clearInterval(sense)
      window.removeEventListener("pointermove", onMove)
      document.removeEventListener("input", onType)
    }
  }, [])

  useEffect(() => {
    if (busy) {
      lastActive.current = active ?? lastActive.current
      wasBusy.current = true
      shared.current.behaviors.clear()
      const timer = setTimeout(() => {
        setDrowsy(false)
        setGame(null)
      }, 0)
      return () => clearTimeout(timer)
    }
    const timer = setTimeout(() => setDrowsy(true), SLEEP_AFTER)
    if (!wasBusy.current) return () => clearTimeout(timer)
    wasBusy.current = false
    const id = lastActive.current
    if (!id) return () => clearTimeout(timer)
    const now = performance.now()
    if (!failed) {
      for (const actor of cast.current.actors) {
        if (actor.id === id || actor.target !== "floor") continue
        shared.current.behaviors.set(actor.id, {
          start: now,
          until: now + 1500,
          act: () => "clap",
        })
      }
      highFiveOwed.current = { id, until: now + 10_000 }
    }
    const done = setTimeout(
      () => setCheer({ id, action: failed ? "fail" : "celebrate" }),
      0
    )
    const over = setTimeout(() => setCheer(null), failed ? 2400 : 1300)
    return () => {
      clearTimeout(timer)
      clearTimeout(done)
      clearTimeout(over)
    }
  }, [busy, active, failed, poke])

  useEffect(() => {
    const onPlay = (event: Event) => {
      const game = (event as CustomEvent<AgentGame>).detail
      const stage = shared.current
      const now = performance.now()
      const { actors, busy } = cast.current
      if (busy || stage.listening) return
      const players: Player[] = actors
        .map((actor, slot) => ({ id: actor.id, slot, actor }))
        .filter(
          ({ actor }) => actor.target === "floor" && actor.action === "idle"
        )
        .map(({ id, slot }) => ({ id, slot }))
      if (players.length < 2) return
      for (const player of players) stage.behaviors.delete(player.id)
      setDrowsy(false)
      setGame(null)
      const adjacent = players.find((player) =>
        players.some((other) => other.slot === player.slot + 1)
      )
      const pair: [string, string] = adjacent
        ? [
            adjacent.id,
            players.find((other) => other.slot === adjacent.slot + 1)!.id,
          ]
        : [players[0].id, players[1].id]
      const starts: Record<AgentGame, () => void> = {
        hide: () => hideAndSeek(players, now, stage),
        tag: () => tag(players, now, stage),
        race: () => race(players, now, stage),
        conga: () => conga(players, now, stage),
        rps: () => rockPaperScissors(pair, now, stage),
        totem: () => totem(pair, now, stage),
        catch: () => setGame(playCatch(pair, now, stage)),
        party: () => party(players, now, stage),
      }
      starts[game]?.()
      nextEvent.current = now + 8000
    }
    window.addEventListener(PLAY_EVENT, onPlay)
    return () => window.removeEventListener(PLAY_EVENT, onPlay)
  }, [])

  useEffect(() => {
    const timer = setInterval(() => {
      const stage = shared.current
      const now = performance.now()
      for (const [id, behavior] of stage.behaviors) {
        if (behavior.until <= now) stage.behaviors.delete(id)
      }
      setGame((current) => (current && current.until <= now ? null : current))
      const { actors, busy, drowsy } = cast.current
      if (busy || drowsy || stage.dragging > 0 || stage.listening) return
      const free: Player[] = actors
        .map((actor, slot) => ({ actor, slot }))
        .filter(
          ({ actor }) =>
            actor.target === "floor" &&
            actor.action === "idle" &&
            !stage.behaviors.has(actor.id)
        )
        .map(({ actor, slot }) => ({ id: actor.id, slot }))
      const pairAt = (rightSlot: number): [string, string] | null => {
        const right = free.find((player) => player.slot === rightSlot)
        const left = free.find((player) => player.slot === rightSlot + 1)
        return right && left ? [right.id, left.id] : null
      }

      const owed = highFiveOwed.current
      if (owed) {
        const slot = actors.findIndex((actor) => actor.id === owed.id)
        const at = stage.positions.get(owed.id)
        const home = floorSpot(slot, 0)
        const back =
          at &&
          home &&
          Math.abs(at.x - home.x) < 40 &&
          Math.abs(at.y - home.y) < 8
        const players = back ? (pairAt(slot) ?? pairAt(slot - 1)) : null
        if (players) {
          highFive(players, now + 200, stage)
          highFiveOwed.current = null
          nextEvent.current = now + 6000
          return
        }
        if (now > owed.until) highFiveOwed.current = null
        else return
      }

      const cursor = stage.cursor
      const floor = floorRect()
      if (cursor && floor && Math.random() < 0.08) {
        const near = free.find((player) => {
          const at = stage.positions.get(player.id)
          return (
            at &&
            Math.abs(at.x - cursor.x) < 140 &&
            cursor.y < floor.top &&
            cursor.y > floor.top - 220
          )
        })
        if (near) {
          peekaboo(near.id, now, stage)
          return
        }
      }

      if (now < nextEvent.current || free.length === 0) return
      nextEvent.current = now + 5000 + Math.random() * 6000

      const pairs = free
        .map(({ slot }) => pairAt(slot))
        .filter((players) => players !== null)
      const events: [number, () => void][] = [
        [3, () => solo(pick(free).id, now, stage)],
      ]
      if (free.length >= 2) {
        events.push(
          [4, () => hideAndSeek(free, now, stage)],
          [2, () => tag(free, now, stage)],
          [2, () => race(free, now, stage)]
        )
      }
      if (free.length >= 3) {
        events.push(
          [1.5, () => conga(free, now, stage)],
          [1, () => party(free, now, stage)]
        )
      }
      if (pairs.length > 0) {
        events.push(
          [2, () => chat(pick(pairs), now, stage)],
          [2, () => setGame(playCatch(pick(pairs), now, stage))],
          [1, () => highFive(pick(pairs), now, stage)],
          [2, () => rockPaperScissors(pick(pairs), now, stage)],
          [1.5, () => totem(pick(pairs), now, stage)]
        )
      }
      const total = events.reduce((sum, [weight]) => sum + weight, 0)
      let roll = Math.random() * total
      for (const [weight, start] of events) {
        roll -= weight
        if (roll <= 0) {
          start()
          return
        }
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  if (!riveFile || status !== "success") return null
  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden">
      {actors.map((actor, slot) => (
        <Walker
          key={actor.id}
          actor={actor}
          slot={slot}
          file={riveFile}
          shared={shared}
          drowsy={drowsy}
          cheer={cheer?.id === actor.id ? cheer.action : null}
          activeId={busy ? active : undefined}
          onPoke={() => {
            setDrowsy(false)
            setPoke((count) => count + 1)
          }}
          onDragging={(change) => {
            shared.current.dragging += change
          }}
        />
      ))}
      {game && <Ball game={game} shared={shared} />}
    </div>
  )
}
