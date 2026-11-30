"use client"

import { useEffect, useState, useTransition } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import {
  CpuIcon,
  ListIcon,
  MoreHorizontalIcon,
  PlayIcon,
  RotateCwIcon,
  SquareIcon,
} from "lucide-react"
import { Controller, useForm, useWatch } from "react-hook-form"

import {
  endSandboxProcess,
  powerSandboxAction,
  resizeSandboxAction,
  sandboxProcesses,
} from "@/actions/sandbox"
import type { MonitorSandbox } from "@/components/sandbox-monitor"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { sandboxResizeSchema, type SandboxResize } from "@/db/schema"
import type { SandboxProcess, SandboxReading } from "@/lib/sandbox"
import { SANDBOX_MAX, formatBytes } from "@/lib/sandbox-os"

// A sandbox's menu: start, stop or restart it, change its size, and see and
// end the processes using its memory. The dialogs sit beside the menu, not in
// it, so they stay open after the menu closes.
export function SandboxControls({
  sandbox,
  reading,
  onChanged,
}: {
  sandbox: MonitorSandbox
  reading: SandboxReading | null
  onChanged: () => void
}) {
  const [resizing, setResizing] = useState(false)
  const [listing, setListing] = useState(false)
  const [isPowering, startPowering] = useTransition()
  const running = reading?.state === "started"

  function power(action: "start" | "stop" | "restart") {
    startPowering(async () => {
      const result = await powerSandboxAction(sandbox.id, action)
      if (!result.ok) {
        toast.add({
          title: `Couldn't ${action} ${sandbox.name}`,
          description: result.error,
          type: "error",
        })
      }
      onChanged()
    })
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`${sandbox.name} actions`}
              disabled={isPowering}
            />
          }
        >
          {isPowering ? <Spinner /> : <MoreHorizontalIcon />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuGroup>
            {running ? (
              <>
                <DropdownMenuItem onClick={() => power("restart")}>
                  <RotateCwIcon />
                  Restart
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => power("stop")}>
                  <SquareIcon />
                  Stop
                </DropdownMenuItem>
              </>
            ) : (
              <DropdownMenuItem
                disabled={!reading}
                onClick={() => power("start")}
              >
                <PlayIcon />
                Start
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              disabled={!reading}
              onClick={() => setResizing(true)}
            >
              <CpuIcon />
              Resize
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!running}
              onClick={() => setListing(true)}
            >
              <ListIcon />
              Processes
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={resizing} onOpenChange={setResizing}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Resize {sandbox.name}</DialogTitle>
          </DialogHeader>
          {reading && (
            <ResizeForm
              sandboxId={sandbox.id}
              reading={reading}
              onDone={() => {
                setResizing(false)
                onChanged()
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={listing} onOpenChange={setListing}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Processes in {sandbox.name}</DialogTitle>
          </DialogHeader>
          <ProcessList sandboxId={sandbox.id} onEnded={onChanged} />
        </DialogContent>
      </Dialog>
    </>
  )
}

const range = (max: number) =>
  Array.from({ length: max }, (_, index) => index + 1)

function ResizeForm({
  sandboxId,
  reading,
  onDone,
}: {
  sandboxId: string
  reading: SandboxReading
  onDone: () => void
}) {
  // The dialog unmounts its content when closed, so every open starts from
  // the sandbox as it is now.
  const form = useForm<SandboxResize>({
    resolver: zodResolver(sandboxResizeSchema),
    defaultValues: { cpu: reading.cpu, memory: reading.memory },
  })
  const [cpu, memory] = useWatch({
    control: form.control,
    name: ["cpu", "memory"],
  })
  const shrinking =
    reading.state === "started" &&
    (cpu < reading.cpu || memory < reading.memory)

  async function onSubmit(values: SandboxResize) {
    try {
      const result = await resizeSandboxAction(sandboxId, values)
      if (result.ok) {
        toast.add({
          title: "Resized",
          description: `It has ${result.allocation.cpu} vCPU and ${result.allocation.memory} GiB of memory now.`,
          type: "success",
        })
        onDone()
      } else {
        toast.add({
          title: "Daytona didn't resize it",
          description: result.error,
          type: "warning",
        })
      }
    } catch {
      toast.add({
        title: "Couldn't resize it",
        description: "Something went wrong. Please try again.",
        type: "error",
      })
    }
  }

  const select = (
    name: "cpu" | "memory",
    label: string,
    max: number,
    unit: string
  ) => (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => {
        const items = range(max).map((value) => ({
          value,
          label: `${value} ${unit}`,
        }))
        return (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={`resize-${name}`}>{label}</FieldLabel>
            <Select
              items={items}
              value={field.value}
              onValueChange={(next) => field.onChange(Number(next))}
            >
              <SelectTrigger
                id={`resize-${name}`}
                className="w-full"
                aria-invalid={fieldState.invalid}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )
      }}
    />
  )

  const isSubmitting = form.formState.isSubmitting

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex flex-col gap-4"
    >
      <FieldGroup className="grid grid-cols-2 gap-4">
        {select("cpu", "vCPUs", SANDBOX_MAX.cpu, "vCPU")}
        {select("memory", "Memory", SANDBOX_MAX.memory, "GiB")}
      </FieldGroup>
      {shrinking && (
        <FieldDescription>
          Shrinking stops and restarts it, ending what it&apos;s running.
        </FieldDescription>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button
          type="submit"
          disabled={
            isSubmitting || (cpu === reading.cpu && memory === reading.memory)
          }
        >
          {isSubmitting && <Spinner data-icon="inline-start" />}
          Resize
        </Button>
      </DialogFooter>
    </form>
  )
}

function ProcessList({
  sandboxId,
  onEnded,
}: {
  sandboxId: string
  onEnded: () => void
}) {
  const [processes, setProcesses] = useState<SandboxProcess[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let current = true
    sandboxProcesses(sandboxId).then(
      (rows) => {
        if (current) setProcesses(rows)
      },
      () => {
        if (current) setError("Couldn't list its processes.")
      }
    )
    return () => {
      current = false
    }
  }, [sandboxId, nonce])

  if (error) return <p className="text-sm text-destructive">{error}</p>
  if (!processes) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-8 w-full" />
        ))}
      </div>
    )
  }

  return (
    <div className="max-h-[60svh] overflow-y-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Process</TableHead>
            <TableHead className="text-right">Memory</TableHead>
            <TableHead className="w-20">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {processes.map((process) => (
            <TableRow key={process.pid}>
              <TableCell className="max-w-0">
                <div className="truncate font-medium">{process.name}</div>
                <div className="truncate font-mono text-xs text-muted-foreground">
                  {process.pid} · {process.command}
                </div>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatBytes(process.memory)}
              </TableCell>
              <TableCell className="text-right">
                {!process.system && (
                  <EndProcessButton
                    sandboxId={sandboxId}
                    process={process}
                    onEnded={() => {
                      setNonce((count) => count + 1)
                      onEnded()
                    }}
                  />
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function EndProcessButton({
  sandboxId,
  process,
  onEnded,
}: {
  sandboxId: string
  process: SandboxProcess
  onEnded: () => void
}) {
  const [isEnding, startTransition] = useTransition()
  const [open, setOpen] = useState(false)

  function end() {
    startTransition(async () => {
      const result = await endSandboxProcess(sandboxId, process.pid)
      setOpen(false)
      if (result.ok) {
        toast.add({
          title: `Ended ${process.name}`,
          description: `${formatBytes(process.memory)} freed.`,
          type: "success",
        })
        onEnded()
      } else {
        toast.add({
          title: `Couldn't end ${process.name}`,
          description: result.error,
          type: "error",
        })
      }
    })
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="outline" size="xs" />}>
        End
      </AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>End {process.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            A bot using it loses what it was doing.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isEnding}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={isEnding}
            onClick={end}
          >
            {isEnding && <Spinner data-icon="inline-start" />}
            End it
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
