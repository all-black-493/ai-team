import type { Sandbox } from "@daytona/sdk"
import { tool, type ToolSet } from "ai"
import { nanoid } from "nanoid"
import { z } from "zod"

import type { GroupMember, GroupState } from "@/chats/governance-data"
import type { WorkSandbox } from "@/chats/sandboxes"
import { getStartedSandbox, type SandboxOwner } from "@/lib/sandbox"
import { SANDBOX_OS } from "@/lib/sandbox-os"

export const TEAM_TOOLS = [
  "team_sandboxes",
  "send_files",
  "fetch_files",
  "teammate_url",
]

// More than this goes through the worker in memory, so it's refused.
const MAX_TRANSFER_BYTES = 100 * 1024 * 1024
const URL_SECONDS = 60 * 60

const listFormat = new Intl.ListFormat("en", {
  style: "long",
  type: "conjunction",
})

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const lastPart = (path: string) =>
  path.replace(/\/+$/, "").split("/").at(-1) || "files"

type Placed = Pick<GroupMember, "id" | "name"> & { sandbox: WorkSandbox | null }

// Who works where in a group, one sandbox a line, for the bots' prompt.
export function describeTeam(state: GroupState, botId: string) {
  const bySandbox = Map.groupBy(
    state.members.filter((member) => member.sandbox),
    (member) => member.sandbox!.id
  )
  return [...bySandbox.values()]
    .map((members) => {
      const sandbox = members[0].sandbox!
      const yours = members.some((member) => member.id === botId)
      const names = listFormat.format(members.map((member) => member.name))
      return `- "${sandbox.name}" (${SANDBOX_OS[sandbox.os].name}${sandbox.groupChatId ? ", shared" : ""}): ${names}${yours ? " (yours)" : ""}`
    })
    .join("\n")
}

// What the prompt says about a bot's sandbox: its system, whether it has a
// desktop, and in a group who it shares it with.
export function sandboxPrompt(state: GroupState | null, bot: Placed) {
  const sandbox = bot.sandbox
  if (!sandbox) return { noSandbox: true }
  const os = SANDBOX_OS[sandbox.os]
  const group = state?.kind === "group" ? state : null
  const mates =
    group?.members
      .filter(
        (member) => member.id !== bot.id && member.sandbox?.id === sandbox.id
      )
      .map((member) => member.name) ?? []
  return {
    sandbox: true,
    sandboxOs: os.name,
    sandboxUser: os.image
      ? "You work as root, and install what you need with the system's package manager."
      : "You work as the daytona user, with sudo.",
    desktop: os.desktop || undefined,
    noDesktop: !os.desktop || undefined,
    sharedWith: mates.length > 0 ? listFormat.format(mates) : undefined,
    sharedParts: os.desktop
      ? "files, running processes and desktop"
      : "files and running processes",
    ownSandbox: mates.length === 0 || undefined,
  }
}

// Tools for working across a group's sandboxes: who's where, moving files
// and folders between them, and reaching a server another bot runs. A bot
// that shares its sandbox needs none of this to reach the bots it shares
// with, only the others.
export function createTeamTools({
  state,
  bot,
  owner,
}: {
  state: GroupState
  bot: Placed
  owner: SandboxOwner
}): ToolSet {
  const mine = bot.sandbox
  if (!mine) return {}
  const others = state.members.filter(
    (member) => member.id !== bot.id && member.sandbox
  )
  if (others.length === 0) return {}

  const started = new Map<string, Promise<Sandbox>>()
  function open(sandbox: WorkSandbox) {
    let ready = started.get(sandbox.daytonaId)
    if (!ready) {
      ready = getStartedSandbox(sandbox.daytonaId, owner).catch((error) => {
        started.delete(sandbox.daytonaId)
        throw error
      })
      started.set(sandbox.daytonaId, ready)
    }
    return ready
  }

  function teammate(name: string) {
    const wanted = name.trim().toLowerCase()
    const matches = others.filter(
      (member) => member.name.toLowerCase() === wanted || member.id === name
    )
    if (matches.length === 1) return matches[0]
    throw new Error(
      matches.length === 0
        ? `No bot called ${name} has a sandbox here. Teammates: ${others.map((member) => member.name).join(", ")}.`
        : `More than one bot is called ${name}; use its ID.`
    )
  }

  async function home(sandbox: Sandbox) {
    return (await sandbox.getUserHomeDir()) ?? "/root"
  }
  const expand = (path: string, dir: string) =>
    path === "~" ? dir : path.startsWith("~/") ? `${dir}${path.slice(1)}` : path

  async function copy(
    from: Sandbox,
    to: Sandbox,
    path: string,
    destination: string | undefined,
    inbox: string
  ) {
    const source = expand(path, await home(from))
    const target = expand(
      destination ?? `~/inbox/${inbox}/${lastPart(source)}`,
      await home(to)
    )
    const details = await from.fs.getFileDetails(source)
    if (!details.isDir) {
      if (details.size > MAX_TRANSFER_BYTES) {
        throw new Error("That file is over 100 MB. Split it first.")
      }
      const bytes = await from.fs.downloadFile(source)
      const folder = target.split("/").slice(0, -1).join("/")
      if (folder)
        await to.process.executeCommand(`mkdir -p ${shellQuote(folder)}`)
      await to.fs.uploadFile(bytes, target)
      return { copied: target, bytes: bytes.length }
    }
    // A folder goes over as one archive, made where it is and unpacked where
    // it's going.
    const archive = `/tmp/team-${nanoid(8)}.tgz`
    try {
      const packed = await from.process.executeCommand(
        `tar -czf ${shellQuote(archive)} -C ${shellQuote(source)} .`
      )
      if (packed.exitCode !== 0) {
        throw new Error(`Couldn't pack the folder: ${packed.result.trim()}`)
      }
      const bytes = await from.fs.downloadFile(archive)
      if (bytes.length > MAX_TRANSFER_BYTES) {
        throw new Error("That folder is over 100 MB packed. Send less of it.")
      }
      await to.fs.uploadFile(bytes, archive)
      const unpacked = await to.process.executeCommand(
        `mkdir -p ${shellQuote(target)} && tar -xzf ${shellQuote(archive)} -C ${shellQuote(target)}; status=$?; rm -f ${shellQuote(archive)}; exit $status`
      )
      if (unpacked.exitCode !== 0) {
        throw new Error(`Couldn't unpack the folder: ${unpacked.result.trim()}`)
      }
      return { copied: target, bytes: bytes.length, folder: true }
    } finally {
      await from.process
        .executeCommand(`rm -f ${shellQuote(archive)}`)
        .catch(() => undefined)
    }
  }

  const sameSandbox = (other: Placed, path: string) => ({
    sameSandbox: true,
    note: `${other.name} works in your sandbox, so it already has ${path}. Tell it where to look.`,
  })

  return {
    team_sandboxes: tool({
      description:
        "See which sandbox each bot in the group works in, its system, and which bots share one.",
      inputSchema: z.object({}),
      execute: async () => ({
        sandboxes: [
          ...Map.groupBy(
            [bot, ...others].filter((member) => member.sandbox),
            (member) => member.sandbox!.id
          ).values(),
        ].map((members) => {
          const sandbox = members[0].sandbox!
          return {
            name: sandbox.name,
            system: SANDBOX_OS[sandbox.os].name,
            shared: sandbox.groupChatId !== null,
            bots: members.map((member) => member.name),
            yours: members.some((member) => member.id === bot.id),
          }
        }),
      }),
    }),

    send_files: tool({
      description:
        "Copy a file or folder from your sandbox into another bot's sandbox. It lands in their ~/inbox/<your name>/ unless you give a destination. Tell them in the chat what you sent.",
      inputSchema: z.object({
        to: z.string().describe("The bot to send to, by name"),
        path: z.string().describe("The file or folder in your sandbox"),
        destination: z
          .string()
          .optional()
          .describe("Where it goes in their sandbox, ~ for their home"),
      }),
      execute: async ({ to, path, destination }) => {
        const other = teammate(to)
        if (other.sandbox!.id === mine.id) return sameSandbox(other, path)
        const result = await copy(
          await open(mine),
          await open(other.sandbox!),
          path,
          destination,
          bot.name
        )
        return { ...result, to: other.name }
      },
    }),

    fetch_files: tool({
      description:
        "Copy a file or folder from another bot's sandbox into yours. It lands in your ~/inbox/<their name>/ unless you give a destination.",
      inputSchema: z.object({
        from: z.string().describe("The bot to fetch from, by name"),
        path: z.string().describe("The file or folder in their sandbox"),
        destination: z
          .string()
          .optional()
          .describe("Where it goes in your sandbox, ~ for your home"),
      }),
      execute: async ({ from, path, destination }) => {
        const other = teammate(from)
        if (other.sandbox!.id === mine.id) return sameSandbox(other, path)
        const result = await copy(
          await open(other.sandbox!),
          await open(mine),
          path,
          destination,
          other.name
        )
        return { ...result, from: other.name }
      },
    }),

    teammate_url: tool({
      description:
        "Get a link to a port another bot is serving in its sandbox, such as an API or a web app, to call from your sandbox with curl. The link works for an hour, and only while they serve on that port.",
      inputSchema: z.object({
        teammate: z.string().describe("The bot serving it, by name"),
        port: z.number().int().min(1).max(65535),
      }),
      execute: async ({ teammate: name, port }) => {
        const other = teammate(name)
        if (other.sandbox!.id === mine.id) {
          return {
            url: `http://localhost:${port}`,
            note: `${other.name} works in your sandbox: reach it on localhost.`,
          }
        }
        const sandbox = await open(other.sandbox!)
        const { url } = await sandbox.getSignedPreviewUrl(port, URL_SECONDS)
        return { url, expiresInMinutes: URL_SECONDS / 60 }
      },
    }),
  }
}
