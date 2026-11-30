"use client"

import {
  ArrowLeftRightIcon,
  EyeOffIcon,
  FootprintsIcon,
  HandIcon,
  LayersIcon,
  MusicIcon,
  PartyPopperIcon,
  PersonStandingIcon,
  TimerIcon,
  type LucideIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { usePixelAgents } from "@/hooks/use-pixel-agents"

export const AGENT_GAMES = [
  "hide",
  "tag",
  "race",
  "conga",
  "rps",
  "totem",
  "catch",
  "party",
] as const

export type AgentGame = (typeof AGENT_GAMES)[number]

export const PLAY_EVENT = "agents:play"

const GAMES: Record<
  AgentGame,
  { label: string; icon: LucideIcon; players: number }
> = {
  hide: { label: "Hide and seek", icon: EyeOffIcon, players: 2 },
  tag: { label: "Tag", icon: FootprintsIcon, players: 2 },
  race: { label: "Race", icon: TimerIcon, players: 2 },
  conga: { label: "Conga line", icon: MusicIcon, players: 3 },
  rps: { label: "Rock, paper, scissors", icon: HandIcon, players: 2 },
  totem: { label: "Totem pole", icon: LayersIcon, players: 2 },
  catch: { label: "Catch", icon: ArrowLeftRightIcon, players: 2 },
  party: { label: "Dance party", icon: PartyPopperIcon, players: 2 },
}

export function AgentMenu({ players }: { players: number }) {
  const [on, setOn] = usePixelAgents()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label="Characters" />}
      >
        <PersonStandingIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuCheckboxItem checked={on} onCheckedChange={setOn}>
            Show characters
          </DropdownMenuCheckboxItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Play</DropdownMenuLabel>
          {AGENT_GAMES.map((game) => {
            const { label, icon: Icon, players: needed } = GAMES[game]
            return (
              <DropdownMenuItem
                key={game}
                disabled={!on || players < needed}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent(PLAY_EVENT, { detail: game })
                  )
                }
              >
                <Icon />
                {label}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
