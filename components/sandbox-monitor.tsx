"use client"

import { useEffect, useState } from "react"
import { TriangleAlertIcon } from "lucide-react"
import { Area, AreaChart, XAxis, YAxis } from "recharts"

import { ChatAvatar } from "@/components/chat-avatar"
import { SandboxControls } from "@/components/sandbox-controls"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCost } from "@/lib/budget"
import type { SandboxReading } from "@/lib/sandbox"
import {
  SANDBOX_OS,
  describeAllocation,
  formatBytes,
  type SandboxOs,
} from "@/lib/sandbox-os"
import { hourlyCost } from "@/lib/sandbox-policy"
import { cn } from "@/lib/utils"

export type MonitorSandbox = {
  id: string
  name: string
  os: SandboxOs
  shared: boolean
  bots: { id: string; name: string; avatar: string }[]
  group?: { id: string; name: string } | null
}

type Reading = SandboxReading | { error: string }
type Sample = { at: number; cpu: number; memory: number }

const POLL_MS = 3000
// Two minutes of samples at that rate.
const KEPT_SAMPLES = 40
const WARN_AT = 75
const DANGER_AT = 90

const isReading = (reading: Reading | undefined): reading is SandboxReading =>
  reading !== undefined && !("error" in reading)

function grow(
  history: Record<string, Sample[]>,
  readings: Record<string, Reading>
) {
  const next = { ...history }
  for (const [id, reading] of Object.entries(readings)) {
    if (!isReading(reading) || !reading.usage) continue
    const at = Date.parse(reading.usage.at)
    const kept = next[id] ?? []
    if (kept.at(-1)?.at === at) continue
    next[id] = [
      ...kept,
      { at, cpu: reading.usage.cpuPct, memory: reading.usage.memUsed },
    ].slice(-KEPT_SAMPLES)
  }
  return next
}

// Polls the sandboxes' usage while the page is in view, keeping the last
// couple of minutes of samples for each one's trend.
function useSandboxReadings(ids: string[]) {
  const key = ids.join(",")
  const [state, setState] = useState<{
    readings: Record<string, Reading>
    history: Record<string, Sample[]>
  }>({ readings: {}, history: {} })
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (!key) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
      if (document.visibilityState === "visible") {
        try {
          const response = await fetch(
            `/api/sandboxes/metrics?ids=${encodeURIComponent(key)}`,
            { cache: "no-store" }
          )
          if (response.ok) {
            const { readings } = (await response.json()) as {
              readings: Record<string, Reading>
            }
            if (!stopped) {
              setState((previous) => ({
                readings,
                history: grow(previous.history, readings),
              }))
            }
          }
        } catch {
          // A missed reading; the next poll tries again.
        }
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [key, nonce])

  return { ...state, refresh: () => setNonce((count) => count + 1) }
}

// The live view of some sandboxes: what each is using, as it happens, and
// controls to start, stop, resize and free memory. With `summary`, a row of
// totals across them leads.
export function SandboxMonitor({
  sandboxes,
  summary,
  className,
}: {
  sandboxes: MonitorSandbox[]
  summary?: boolean
  className?: string
}) {
  const { readings, history, refresh } = useSandboxReadings(
    sandboxes.map((sandbox) => sandbox.id)
  )
  return (
    <div className="flex flex-col gap-6">
      {summary && <Totals sandboxes={sandboxes} readings={readings} />}
      <div className={cn("grid gap-4", className)}>
        {sandboxes.map((sandbox) => (
          <SandboxCard
            key={sandbox.id}
            sandbox={sandbox}
            reading={readings[sandbox.id]}
            history={history[sandbox.id] ?? []}
            onChanged={refresh}
          />
        ))}
      </div>
    </div>
  )
}

function Totals({
  sandboxes,
  readings,
}: {
  sandboxes: MonitorSandbox[]
  readings: Record<string, Reading>
}) {
  const known = sandboxes
    .map((sandbox) => readings[sandbox.id])
    .filter(isReading)
  const running = known.filter((reading) => reading.state === "started")
  const used = running.reduce(
    (sum, reading) => sum + (reading.usage?.memUsed ?? 0),
    0
  )
  const given = running.reduce((sum, reading) => sum + reading.memory, 0)
  const cost = running.reduce((sum, reading) => sum + hourlyCost(reading), 0)
  const loading = known.length === 0 && sandboxes.length > 0
  return (
    <dl className="grid gap-4 sm:grid-cols-3">
      <Total label="Running" loading={loading}>
        {running.length}
        <span className="text-sm text-muted-foreground">
          of {sandboxes.length}
        </span>
      </Total>
      <Total label="Memory in use" loading={loading}>
        {formatBytes(used)}
        <span className="text-sm text-muted-foreground">of {given} GiB</span>
      </Total>
      <Total label="Cost while running" loading={loading}>
        {formatCost(cost)}
        <span className="text-sm text-muted-foreground">an hour</span>
      </Total>
    </dl>
  )
}

function Total({
  label,
  loading,
  children,
}: {
  label: string
  loading: boolean
  children: React.ReactNode
}) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-0.5">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="flex items-baseline gap-2 text-2xl font-medium tabular-nums">
          {loading ? <Skeleton className="h-8 w-24" /> : children}
        </dd>
      </CardContent>
    </Card>
  )
}

const STATES: Record<string, string> = {
  started: "Running",
  stopped: "Stopped",
  archived: "Archived",
  starting: "Starting",
  stopping: "Stopping",
  restoring: "Starting",
  archiving: "Archiving",
  resizing: "Resizing",
  creating: "Creating",
  error: "Error",
  build_failed: "Error",
}

function SandboxCard({
  sandbox,
  reading,
  history,
  onChanged,
}: {
  sandbox: MonitorSandbox
  reading: Reading | undefined
  history: Sample[]
  onChanged: () => void
}) {
  const ready = isReading(reading) ? reading : null
  const usage = ready?.state === "started" ? ready.usage : null
  const memoryPct = usage ? (usage.memUsed / usage.memTotal) * 100 : 0
  const diskPct = usage ? (usage.diskUsed / usage.diskTotal) * 100 : 0
  const os = SANDBOX_OS[sandbox.os]

  return (
    <Card size="sm" className="min-w-0">
      <CardHeader>
        <CardTitle className="truncate">{sandbox.name}</CardTitle>
        <CardDescription className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span>{os.name}</span>
          <span aria-hidden>·</span>
          <span className="flex min-w-0 items-center gap-1">
            {sandbox.bots.slice(0, 4).map((bot) => (
              <ChatAvatar
                key={bot.id}
                seed={bot.avatar}
                className="size-4 rounded-sm"
              />
            ))}
            <span className="truncate">
              {sandbox.bots.map((bot) => bot.name).join(", ") || "No bots"}
            </span>
          </span>
          {sandbox.group && (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{sandbox.group.name}</span>
            </>
          )}
        </CardDescription>
        <CardAction className="flex items-center gap-1">
          {ready && (
            <Badge
              variant={ready.state === "started" ? "secondary" : "outline"}
              className="tabular-nums"
            >
              {STATES[ready.state] ?? ready.state}
            </Badge>
          )}
          <SandboxControls
            sandbox={sandbox}
            reading={ready}
            onChanged={onChanged}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {reading === undefined ? (
          <div className="flex flex-col gap-4" aria-busy>
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : !ready ? (
          <p className="text-sm text-destructive">
            {"error" in reading ? reading.error : "Couldn't read it."}
          </p>
        ) : usage ? (
          <>
            <Meter
              label="CPU"
              percent={usage.cpuPct}
              figure={`${Math.round(usage.cpuPct)}%`}
              of={`of ${ready.cpu} vCPU`}
              trend={history.map((sample) => ({
                at: sample.at,
                value: sample.cpu,
              }))}
              max={100}
              format={(value) => `${Math.round(value)}%`}
            />
            <Meter
              label="Memory"
              percent={memoryPct}
              figure={formatBytes(usage.memUsed)}
              of={`of ${formatBytes(usage.memTotal)}`}
              trend={history.map((sample) => ({
                at: sample.at,
                value: sample.memory,
              }))}
              max={usage.memTotal}
              format={formatBytes}
            />
            <Meter
              label="Disk"
              percent={diskPct}
              figure={formatBytes(usage.diskUsed)}
              of={`of ${formatBytes(usage.diskTotal)}`}
            />
            {memoryPct >= WARN_AT && (
              <p className="flex items-center gap-1.5 text-xs">
                <TriangleAlertIcon
                  className={cn(
                    "size-3.5 shrink-0",
                    memoryPct >= DANGER_AT ? "text-destructive" : "text-warning"
                  )}
                />
                {memoryPct >= DANGER_AT
                  ? "Almost out of memory: end a process or give it more."
                  : "Memory is filling up."}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {ready.state === "started"
              ? "Waiting for its first reading."
              : "Not running, so it uses nothing. It starts when a bot needs it."}
          </p>
        )}
        {ready && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {describeAllocation(ready)} · {formatCost(hourlyCost(ready))} an
            hour while running
          </p>
        )}
      </CardContent>
    </Card>
  )
}

// One resource against its limit: a meter whose fill turns warning yellow,
// then danger red, as it fills, on a lighter step of its own blue, with its
// recent trend under it.
function Meter({
  label,
  percent,
  figure,
  of,
  trend,
  max,
  format,
}: {
  label: string
  percent: number
  figure: string
  of: string
  trend?: { at: number; value: number }[]
  max?: number
  format?: (value: number) => string
}) {
  const clamped = Math.min(Math.max(percent, 0), 100)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className="tabular-nums">
          {figure} <span className="text-xs text-muted-foreground">{of}</span>
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped)}
        aria-valuetext={`${figure} ${of}`}
        className="h-2 overflow-hidden rounded-full bg-usage-track"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-500",
            clamped >= DANGER_AT
              ? "bg-destructive"
              : clamped >= WARN_AT
                ? "bg-warning"
                : "bg-usage"
          )}
          style={{ width: `${Math.max(clamped, clamped > 0 ? 2 : 0)}%` }}
        />
      </div>
      {trend && max !== undefined && format && (
        <Trend label={label} points={trend} max={max} format={format} />
      )}
    </div>
  )
}

function Trend({
  label,
  points,
  max,
  format,
}: {
  label: string
  points: { at: number; value: number }[]
  max: number
  format: (value: number) => string
}) {
  // Room is kept from the start, so the card doesn't jump when the trend
  // arrives.
  if (points.length < 2) return <div className="h-10" aria-hidden />
  return (
    <ChartContainer
      config={{ value: { label, color: "var(--usage)" } }}
      className="aspect-auto h-10 w-full"
      initialDimension={{ width: 240, height: 40 }}
    >
      <AreaChart
        data={points}
        margin={{ top: 3, right: 3, bottom: 0, left: 3 }}
      >
        <XAxis dataKey="at" hide />
        <YAxis domain={[0, max]} hide />
        <ChartTooltip
          cursor
          content={
            <ChartTooltipContent
              hideIndicator
              labelFormatter={(_, payload) => {
                const at = payload?.[0]?.payload?.at
                return typeof at === "number"
                  ? new Date(at).toLocaleTimeString()
                  : null
              }}
              formatter={(value) => (
                <span className="flex w-full justify-between gap-3">
                  <span className="text-muted-foreground">{label}</span>
                  <span className="font-medium tabular-nums">
                    {format(Number(value))}
                  </span>
                </span>
              )}
            />
          }
        />
        <Area
          dataKey="value"
          type="monotone"
          stroke="var(--color-value)"
          strokeWidth={2}
          fill="var(--color-value)"
          fillOpacity={0.12}
          dot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  )
}
