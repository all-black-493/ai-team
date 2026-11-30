// How a group's bots are spread over sandboxes: each in its own, all in one
// they share, or some sharing and some on their own.
export const SANDBOX_MODES = {
  separate: "Each its own",
  shared: "All share one",
  custom: "Mixed",
} as const

export type SandboxMode = keyof typeof SANDBOX_MODES

export const SANDBOX_MODE_IDS = Object.keys(SANDBOX_MODES) as [
  SandboxMode,
  ...SandboxMode[],
]

// A bot placed here works in its own sandbox, the one made with it.
export const OWN_SANDBOX = "own"

export const MAX_SHARED_SANDBOXES = 4

export const sharedSandboxName = (index: number) =>
  `Shared sandbox ${index + 1}`

type Plan<S extends { key: string }> = {
  sandboxMode: SandboxMode
  sandboxes: S[]
  placement: Record<string, string>
}

// Which shared sandboxes a group keeps and where each bot works, from what
// the form says: one sandbox for everyone when they share, none when each
// has its own, and in a mix only the shared sandboxes someone is placed in.
export function arrangeSandboxes<S extends { key: string }>(
  plan: Plan<S>,
  botIds: string[]
) {
  if (plan.sandboxMode === "separate" || plan.sandboxes.length === 0) {
    return {
      sandboxes: [] as S[],
      placement: Object.fromEntries(botIds.map((id) => [id, OWN_SANDBOX])),
    }
  }
  if (plan.sandboxMode === "shared") {
    const [only] = plan.sandboxes
    return {
      sandboxes: [only],
      placement: Object.fromEntries(botIds.map((id) => [id, only.key])),
    }
  }
  const keys = new Set(plan.sandboxes.map((sandbox) => sandbox.key))
  const placement = Object.fromEntries(
    botIds.map((id) => {
      const key = plan.placement[id]
      return [id, key && keys.has(key) ? key : OWN_SANDBOX]
    })
  )
  const used = new Set(Object.values(placement))
  return {
    sandboxes: plan.sandboxes.filter((sandbox) => used.has(sandbox.key)),
    placement,
  }
}
