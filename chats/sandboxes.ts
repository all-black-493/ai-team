import type { SandboxRow } from "@/db/schema"

// Not scoped to a user, so callers check who's asking first. No
// "server-only" guard: the Trigger.dev agent imports this too.

export const sandboxColumns = {
  id: true,
  daytonaId: true,
  name: true,
  os: true,
  cpu: true,
  memory: true,
  disk: true,
  botId: true,
  groupChatId: true,
  desktopUrl: true,
  desktopUrlExpiresAt: true,
} as const

export type WorkSandbox = Pick<SandboxRow, keyof typeof sandboxColumns>

// The sandbox a bot works in during a chat: the group's shared one its
// membership places it in, or else its own. A group's own bots, such as its
// moderator, have neither.
export function workSandbox(
  membership: { sandbox: WorkSandbox | null },
  bot: { sandbox: WorkSandbox | null }
) {
  return membership.sandbox ?? bot.sandbox ?? null
}
