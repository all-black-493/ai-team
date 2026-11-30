import {
  Daytona,
  DaytonaNotFoundError,
  Image,
  type CreateSandboxFromImageParams,
  type CreateSandboxFromSnapshotParams,
  type Sandbox,
} from "@daytona/sdk"

import { db } from "@/db"
import { sandboxEvents, type SandboxSettings } from "@/db/schema"
import {
  DEFAULT_SANDBOX_OS,
  SANDBOX_OS,
  SANDBOX_SIZES,
  sizeFor,
  type Allocation,
  type SandboxOs,
} from "@/lib/sandbox-os"
import {
  SANDBOX_DEFAULTS,
  domainsOf,
  type NetworkPolicy,
} from "@/lib/sandbox-policy"

// Server code only, though there's no "server-only" guard: the Trigger.dev
// agent imports this too, and that package throws outside React's server
// environment.

// Made per call: the constructor throws when DAYTONA_API_KEY is missing, and
// at module level that would break every action that imports this file.
function daytona() {
  // The endpoint is passed explicitly. Otherwise, when a .env file in the
  // working directory also sets it (trigger dev loads .env into the worker),
  // the SDK can't tell where it came from and refuses to run. Unset, it's
  // Daytona's default.
  return new Daytona({ apiUrl: process.env.DAYTONA_API_URL })
}

export type SandboxOwner = { userId?: string | null; botId?: string | null }

export type SandboxPolicy = {
  networkPolicy: NetworkPolicy
  allowedDomains: string | null
  autoStopMinutes: number
  autoArchiveDays: number
}

export type SandboxSpec = SandboxPolicy & Allocation & { os: SandboxOs }

// Settings from a form, with the defaults for anything left out.
export function specOf(settings: Partial<SandboxSettings> = {}): SandboxSpec {
  const small = SANDBOX_SIZES.small
  return {
    os: settings.os ?? DEFAULT_SANDBOX_OS,
    cpu: settings.cpu ?? small.cpu,
    memory: settings.memory ?? small.memory,
    disk: settings.disk ?? small.disk,
    networkPolicy: settings.networkPolicy ?? "default",
    allowedDomains: settings.allowedDomains || null,
    autoStopMinutes:
      settings.autoStopMinutes ?? SANDBOX_DEFAULTS.autoStopMinutes,
    autoArchiveDays:
      settings.autoArchiveDays ?? SANDBOX_DEFAULTS.autoArchiveDays,
  }
}

// Building an image the first time takes a while; after that Daytona has it.
const CREATE_TIMEOUT_SECONDS = 300

// Times a Daytona call and records how it went.
export async function tracked<T>(
  sandboxId: string,
  action: string,
  owner: SandboxOwner,
  run: () => Promise<T>,
  cold = false
) {
  const started = Date.now()
  try {
    const result = await run()
    await record(sandboxId, action, owner, true, started, cold)
    return result
  } catch (error) {
    await record(sandboxId, action, owner, false, started, cold, error)
    throw error
  }
}

export async function recordSandboxCall(
  sandboxId: string,
  action: string,
  owner: SandboxOwner,
  call: { ok: boolean; started: number; cold?: boolean; error?: unknown }
) {
  await record(
    sandboxId,
    action,
    owner,
    call.ok,
    call.started,
    call.cold ?? false,
    call.error
  )
}

async function record(
  sandboxId: string,
  action: string,
  owner: SandboxOwner,
  ok: boolean,
  started: number,
  cold: boolean,
  error?: unknown
) {
  await db
    .insert(sandboxEvents)
    .values({
      sandboxId,
      action,
      userId: owner.userId ?? null,
      botId: owner.botId ?? null,
      ok,
      cold,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message.slice(0, 500) : null,
    })
    .catch((failure) =>
      console.error("Couldn't record a sandbox event", failure)
    )
}

function networkParams(policy: SandboxPolicy) {
  if (policy.networkPolicy === "blocked") return { networkBlockAll: true }
  if (policy.networkPolicy === "domains") {
    return { domainAllowList: domainsOf(policy.allowedDomains).join(",") }
  }
  return {}
}

const lifecycleParams = (policy: SandboxPolicy) => ({
  autoStopInterval: policy.autoStopMinutes,
  autoArchiveInterval: policy.autoArchiveDays * 24 * 60,
})

// What a sandbox is created from: Debian is Daytona's snapshot of the size
// that holds it; another system is its image with our tools added.
function sourceOf(spec: SandboxSpec) {
  const os = SANDBOX_OS[spec.os]
  if (!os.image) {
    return { snapshot: SANDBOX_SIZES[sizeFor(spec)].snapshot }
  }
  return {
    image: Image.base(os.image).runCommands(os.setup),
    resources: { cpu: spec.cpu, memory: spec.memory, disk: spec.disk },
  }
}

// A new Daytona sandbox under these settings. Returns its ID and what it was
// given, which for Debian is its snapshot's size.
export async function createSandbox(spec: SandboxSpec, owner: SandboxOwner) {
  const started = Date.now()
  const params: CreateSandboxFromSnapshotParams | CreateSandboxFromImageParams =
    {
      ...networkParams(spec),
      ...lifecycleParams(spec),
      labels: { app: "ai-team", os: spec.os },
      ...sourceOf(spec),
    }
  try {
    const sandbox = await daytona().create(params, {
      timeout: CREATE_TIMEOUT_SECONDS,
    })
    await record(sandbox.id, "create", owner, true, started, true)
    return {
      daytonaId: sandbox.id,
      cpu: sandbox.cpu,
      memory: sandbox.memory,
      disk: sandbox.disk,
    }
  } catch (error) {
    await record("none", "create", owner, false, started, true, error)
    throw error
  }
}

// Applies a changed policy to a sandbox. Lifecycle settings always apply;
// Daytona refuses network settings below its Tier 3, and that refusal comes
// back as `networkError` rather than failing the rest.
export async function applySandboxPolicy(
  sandboxId: string,
  policy: SandboxPolicy,
  owner: SandboxOwner
) {
  const sandbox = await tracked(sandboxId, "get", owner, () =>
    daytona().get(sandboxId)
  )
  const lifecycle = lifecycleParams(policy)
  await tracked(sandboxId, "set-autostop", owner, () =>
    sandbox.setAutostopInterval(lifecycle.autoStopInterval)
  )
  await tracked(sandboxId, "set-autoarchive", owner, () =>
    sandbox.setAutoArchiveInterval(lifecycle.autoArchiveInterval)
  )
  const network =
    policy.networkPolicy === "default"
      ? { networkBlockAll: false }
      : networkParams(policy)
  try {
    await tracked(sandboxId, "set-network", owner, () =>
      sandbox.updateNetworkSettings(network)
    )
    return { networkError: null }
  } catch (error) {
    return { networkError: messageOf(error) }
  }
}

export async function deleteSandbox(
  sandboxId: string,
  owner: SandboxOwner = {}
) {
  const client = daytona()
  try {
    await tracked(sandboxId, "delete", owner, async () =>
      client.delete(await client.get(sandboxId))
    )
  } catch (error) {
    // Already gone, which is what we wanted.
    if (error instanceof DaytonaNotFoundError) return
    throw error
  }
}

// What went wrong with a Daytona call, in words a user can act on.
export function messageOf(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (/cannot (post|patch) .*\/resize/i.test(message)) {
    return "Daytona hasn't turned on resizing for your account yet. Ask Daytona support to enable it."
  }
  return message || "Daytona refused it"
}

// Changes a sandbox's vCPUs and memory. Daytona grows a running sandbox in
// place; anything else needs it stopped, so it's stopped, resized and
// started again. Returns what it has now.
export async function resizeSandbox(
  sandboxId: string,
  size: Pick<Allocation, "cpu" | "memory">,
  owner: SandboxOwner
) {
  const sandbox = await tracked(sandboxId, "get", owner, () =>
    daytona().get(sandboxId)
  )
  const running = sandbox.state === "started"
  const growing = size.cpu >= sandbox.cpu && size.memory >= sandbox.memory
  if (running && growing) {
    await tracked(sandboxId, "resize", owner, () => sandbox.resize(size))
  } else {
    if (running) {
      await tracked(sandboxId, "stop", owner, () => sandbox.stop())
    }
    try {
      await tracked(sandboxId, "resize", owner, () => sandbox.resize(size))
    } finally {
      if (running) {
        await tracked(sandboxId, "start", owner, () => sandbox.start(), true)
      }
    }
  }
  await sandbox.refreshData()
  return { cpu: sandbox.cpu, memory: sandbox.memory, disk: sandbox.disk }
}

export type SandboxPower = "start" | "stop" | "restart"

export async function powerSandbox(
  sandboxId: string,
  action: SandboxPower,
  owner: SandboxOwner
) {
  const sandbox = await tracked(sandboxId, "get", owner, () =>
    daytona().get(sandboxId)
  )
  if (action !== "start" && sandbox.state === "started") {
    await tracked(sandboxId, "stop", owner, () => sandbox.stop())
  }
  if (action !== "stop" && sandbox.state !== "started") {
    await tracked(sandboxId, "start", owner, () => sandbox.start(), true)
  }
  return sandbox.state
}

export type SandboxReading = {
  state: string
  cpu: number
  memory: number
  disk: number
  usage: {
    cpuPct: number
    memUsed: number
    memCache: number
    memTotal: number
    diskUsed: number
    diskTotal: number
    at: string
  } | null
}

// How a sandbox is doing right now, for the live monitor. Not recorded, and
// it never starts a stopped sandbox: a stopped one has no usage.
export async function readSandbox(sandboxId: string): Promise<SandboxReading> {
  const sandbox = await daytona().get(sandboxId)
  const reading: SandboxReading = {
    state: sandbox.state ?? "unknown",
    cpu: sandbox.cpu,
    memory: sandbox.memory,
    disk: sandbox.disk,
    usage: null,
  }
  if (sandbox.state !== "started") return reading
  const latest = await sandbox.getMetricsLatest().catch(() => null)
  if (latest) {
    reading.usage = {
      cpuPct: latest.cpuUsedPct,
      memUsed: latest.memUsed,
      memCache: latest.memCache,
      memTotal: latest.memTotal,
      diskUsed: latest.diskUsed,
      diskTotal: latest.diskTotal,
      at: new Date(latest.timestamp).toISOString(),
    }
  }
  return reading
}

// The processes using the most memory, read from /proc so it works on every
// system, BusyBox's included. Each line: PID, resident KiB, name, command.
const PROCESS_SCRIPT = `for d in /proc/[0-9]*; do
  [ -r "$d/status" ] || continue
  rss=""; name=""
  while read -r key value rest; do
    case "$key" in Name:) name=$value ;; VmRSS:) rss=$value ;; esac
  done < "$d/status"
  [ -n "$rss" ] || continue
  cmd=$(tr '\\0' ' ' < "$d/cmdline" 2>/dev/null | cut -c1-160)
  printf '%s\\t%s\\t%s\\t%s\\n' "\${d#/proc/}" "$rss" "$name" "$cmd"
done | sort -t "$(printf '\\t')" -k2,2nr | head -n 15`

export type SandboxProcess = {
  pid: number
  memory: number
  name: string
  command: string
  // Daytona's own daemons, which keep the sandbox working.
  system: boolean
}

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

export async function listProcesses(sandboxId: string, owner: SandboxOwner) {
  const sandbox = await getStartedSandbox(sandboxId, owner)
  const { result } = await sandbox.process.executeCommand(
    `sh -c ${shellQuote(PROCESS_SCRIPT)}`
  )
  return result
    .split("\n")
    .filter(Boolean)
    .map((line): SandboxProcess => {
      const [pid, rss, name = "", command = ""] = line.split("\t")
      return {
        pid: Number(pid),
        memory: Number(rss) * 1024,
        name,
        command: command.trim() || name,
        system: Number(pid) === 1 || name.startsWith("daytona"),
      }
    })
    .filter(
      (row) =>
        Number.isFinite(row.pid) &&
        Number.isFinite(row.memory) &&
        // This listing's own shell.
        !row.command.includes("for d in /proc/")
    )
}

export async function killProcess(
  sandboxId: string,
  pid: number,
  owner: SandboxOwner
) {
  const sandbox = await getStartedSandbox(sandboxId, owner)
  const rows = await listProcesses(sandboxId, owner)
  const target = rows.find((row) => row.pid === pid)
  if (target?.system) {
    throw new Error("That process keeps the sandbox running.")
  }
  const { exitCode, result } = await sandbox.process.executeCommand(
    `kill -TERM ${Math.trunc(pid)}`
  )
  if (exitCode !== 0) throw new Error(result.trim() || "It couldn't be ended")
}

// A sandbox only if it's running: looking at it doesn't wake it.
export async function runningSandbox(sandboxId: string) {
  const sandbox = await daytona().get(sandboxId)
  return sandbox.state === "started" ? sandbox : null
}

// A sandbox, ready to use. An idle sandbox stops itself after a while, and a
// stopped or archived one is started again here.
export async function getStartedSandbox(
  sandboxId: string,
  owner: SandboxOwner = {}
) {
  const sandbox = await tracked(sandboxId, "get", owner, () =>
    daytona().get(sandboxId)
  )
  if (sandbox.state === "starting") {
    await tracked(
      sandboxId,
      "start",
      owner,
      () => sandbox.waitUntilStarted(),
      true
    )
  } else if (sandbox.state !== "started") {
    await tracked(sandboxId, "start", owner, () => sandbox.start(), true)
  }
  return sandbox
}

// The desktop (Xvfb, xfce, x11vnc and noVNC) starts when first needed.
export async function startDesktop(sandbox: Sandbox, owner: SandboxOwner = {}) {
  const { status } = await tracked(sandbox.id, "desktop-status", owner, () =>
    sandbox.computerUse.getStatus()
  )
  if (status !== "active") {
    await tracked(
      sandbox.id,
      "desktop-start",
      owner,
      () => sandbox.computerUse.start(),
      true
    )
  }
}

// noVNC, served by websockify on port 6080 in Daytona's default snapshot.
const NOVNC_PORT = 6080

// A sandbox with its desktop running.
export async function startSandboxDesktop(
  sandboxId: string,
  owner: SandboxOwner = {}
) {
  const sandbox = await getStartedSandbox(sandboxId, owner)
  await startDesktop(sandbox, owner)
  return sandbox
}

// A link to the desktop in noVNC, scaled to fit and reconnecting by itself.
// Signed, so an iframe can load it without headers. It survives sandbox
// restarts until it expires; Daytona allows up to 24 hours.
export async function signDesktopUrl(sandbox: Sandbox, seconds: number) {
  const { url } = await sandbox.getSignedPreviewUrl(NOVNC_PORT, seconds)
  return `${url}/vnc.html?autoconnect=true&resize=scale&reconnect=true`
}
