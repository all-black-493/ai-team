// The operating systems a sandbox can run. Debian is Daytona's own image,
// the only one with a desktop. The others are each distribution's official
// image with Python, git and curl added; they run as root.
export const SANDBOX_OS = {
  debian: {
    name: "Debian 13",
    family: "Debian",
    image: null,
    setup: null,
    desktop: true,
  },
  ubuntu: {
    name: "Ubuntu 24.04",
    family: "Ubuntu",
    image: "ubuntu:24.04",
    setup:
      "apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends python3 git curl ca-certificates procps tar && rm -rf /var/lib/apt/lists/*",
    desktop: false,
  },
  fedora: {
    name: "Fedora 41",
    family: "Fedora",
    image: "fedora:41",
    setup: "dnf install -y python3 git curl procps-ng tar && dnf clean all",
    desktop: false,
  },
  alpine: {
    name: "Alpine 3.21",
    family: "Alpine",
    image: "alpine:3.21",
    setup: "apk add --no-cache bash python3 git curl procps tar",
    desktop: false,
  },
} as const

export type SandboxOs = keyof typeof SANDBOX_OS

export const SANDBOX_OS_IDS = Object.keys(SANDBOX_OS) as [
  SandboxOs,
  ...SandboxOs[],
]

export const DEFAULT_SANDBOX_OS: SandboxOs = "debian"

// Daytona's sizes, in vCPUs and GiB. Debian uses the matching default
// snapshot; the other systems are built with these resources.
export const SANDBOX_SIZES = {
  small: {
    name: "Small",
    cpu: 1,
    memory: 1,
    disk: 3,
    snapshot: "daytona-small",
  },
  medium: {
    name: "Medium",
    cpu: 2,
    memory: 4,
    disk: 8,
    snapshot: "daytona-medium",
  },
  large: {
    name: "Large",
    cpu: 4,
    memory: 8,
    disk: 10,
    snapshot: "daytona-large",
  },
} as const

export type SandboxSize = keyof typeof SANDBOX_SIZES

export const SANDBOX_SIZE_IDS = Object.keys(SANDBOX_SIZES) as SandboxSize[]

export const DEFAULT_SANDBOX_SIZE: SandboxSize = "small"

// The most Daytona gives one sandbox.
export const SANDBOX_MAX = { cpu: 4, memory: 8, disk: 10 }

export type Allocation = { cpu: number; memory: number; disk: number }

// The size an allocation is, or null when it was resized to something else.
export function sizeOf({ cpu, memory, disk }: Allocation) {
  return (
    SANDBOX_SIZE_IDS.find((size) => {
      const preset = SANDBOX_SIZES[size]
      return (
        preset.cpu === cpu && preset.memory === memory && preset.disk === disk
      )
    }) ?? null
  )
}

// The smallest size that holds an allocation, to create one from.
export function sizeFor({ cpu, memory }: Pick<Allocation, "cpu" | "memory">) {
  return (
    SANDBOX_SIZE_IDS.find(
      (size) =>
        SANDBOX_SIZES[size].cpu >= cpu && SANDBOX_SIZES[size].memory >= memory
    ) ?? "large"
  )
}

export function describeAllocation({ cpu, memory, disk }: Allocation) {
  return `${cpu} vCPU · ${memory} GiB memory · ${disk} GiB disk`
}

// What memory reads as, in a sandbox: bytes to a short figure.
export function formatBytes(bytes: number) {
  const gib = bytes / 1024 ** 3
  if (gib >= 1) return `${gib.toFixed(gib >= 10 ? 0 : 1)} GiB`
  const mib = bytes / 1024 ** 2
  if (mib >= 1) return `${Math.round(mib)} MiB`
  return `${Math.round(bytes / 1024)} KiB`
}
