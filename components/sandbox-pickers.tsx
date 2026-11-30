"use client"

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  SANDBOX_OS,
  SANDBOX_OS_IDS,
  SANDBOX_SIZES,
  SANDBOX_SIZE_IDS,
  sizeOf,
  type Allocation,
  type SandboxOs,
} from "@/lib/sandbox-os"
import { cn } from "@/lib/utils"

const osItems = SANDBOX_OS_IDS.map((os) => ({
  value: os,
  label: SANDBOX_OS[os].name,
}))

export function OsSelect({
  id,
  value,
  onChange,
  invalid,
  label = "Operating system",
  className,
}: {
  id?: string
  value: SandboxOs
  onChange: (os: SandboxOs) => void
  invalid?: boolean
  label?: string
  className?: string
}) {
  return (
    <Select
      items={osItems}
      value={value}
      onValueChange={(next) => next && onChange(next as SandboxOs)}
    >
      <SelectTrigger
        id={id}
        aria-label={label}
        aria-invalid={invalid}
        className={cn("w-full", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {osItems.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export function SizeToggle({
  value,
  onChange,
  invalid,
  compact,
  label = "Size",
}: {
  value: Allocation
  onChange: (size: Allocation) => void
  invalid?: boolean
  compact?: boolean
  label?: string
}) {
  const current = sizeOf(value)
  return (
    <ToggleGroup
      value={current ? [current] : []}
      onValueChange={(next) => {
        const size = SANDBOX_SIZE_IDS.find((id) => id === next[0])
        if (!size) return
        const { cpu, memory, disk } = SANDBOX_SIZES[size]
        onChange({ cpu, memory, disk })
      }}
      variant="outline"
      size="sm"
      spacing={0}
      aria-label={label}
      aria-invalid={invalid}
    >
      {SANDBOX_SIZE_IDS.map((size) => {
        const preset = SANDBOX_SIZES[size]
        return (
          <ToggleGroupItem key={size} value={size}>
            {compact ? (
              `${preset.memory} GiB`
            ) : (
              <>
                {preset.name}
                <span className="text-muted-foreground">
                  {preset.cpu} vCPU · {preset.memory} GiB
                </span>
              </>
            )}
          </ToggleGroupItem>
        )
      })}
    </ToggleGroup>
  )
}
