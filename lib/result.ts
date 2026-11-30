import { messageOf } from "@/lib/sandbox"

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

// Server Functions' thrown messages are hidden in production, so expected
// failures come back as values the UI can show.
export async function attempt<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    console.error(error)
    return { ok: false, error: messageOf(error) }
  }
}
