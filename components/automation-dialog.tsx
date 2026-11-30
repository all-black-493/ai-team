"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch } from "react-hook-form"

import { createAutomation, updateAutomation } from "@/actions/automation"
import { ChatAvatar } from "@/components/chat-avatar"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  automationInsertSchema,
  type Automation,
  type AutomationInsert,
} from "@/db/schema"
import {
  cronOf,
  DEFAULT_CRON,
  partsOf,
  REPEAT_IDS,
  REPEATS,
  WEEKDAYS,
  type ScheduleParts,
} from "@/lib/automation"

export type AutomationChat = {
  id: string
  title: string
  kind: "direct" | "group"
  members: { id: string; name: string; avatar: string }[]
}

export type EditableAutomation = Pick<
  Automation,
  | "id"
  | "chatId"
  | "botId"
  | "name"
  | "prompt"
  | "cron"
  | "timezone"
  | "enabled"
>

type AutomationDialogProps = {
  chats: AutomationChat[]
  // Pass one to edit it; leave it out to make a new one.
  automation?: EditableAutomation
  // The chat a new one starts in.
  chatId?: string
  trigger?: React.ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function AutomationDialog({
  chats,
  automation,
  chatId,
  trigger,
  open,
  onOpenChange,
}: AutomationDialogProps) {
  const [ownOpen, setOwnOpen] = useState(false)
  const controlled = open !== undefined
  const isOpen = controlled ? open : ownOpen

  function setOpen(next: boolean) {
    if (!controlled) setOwnOpen(next)
    onOpenChange?.(next)
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {!controlled && trigger && <DialogTrigger render={trigger} />}
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {automation ? "Edit automation" : "New automation"}
          </DialogTitle>
          <DialogDescription>
            A bot gets this message on a schedule and works on it in the chat.
          </DialogDescription>
        </DialogHeader>
        <AutomationForm
          chats={chats}
          automation={automation}
          chatId={chatId}
          onSaved={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

const repeatItems = REPEAT_IDS.map((id) => ({ value: id, label: REPEATS[id] }))
const dayItems = WEEKDAYS.map((day, index) => ({
  value: String(index),
  label: day,
}))

function AutomationForm({
  chats,
  automation,
  chatId,
  onSaved,
}: {
  chats: AutomationChat[]
  automation?: EditableAutomation
  chatId?: string
  onSaved: () => void
}) {
  const [timezones] = useState(() => {
    const zones = Intl.supportedValuesOf("timeZone")
    return zones.includes("UTC") ? zones : ["UTC", ...zones]
  })
  const [timezone] = useState(
    () =>
      automation?.timezone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC"
  )
  const firstChat = chats.find((chat) => chat.id === chatId) ?? chats[0]
  const form = useForm({
    resolver: zodResolver(automationInsertSchema),
    defaultValues: {
      chatId: automation?.chatId ?? firstChat?.id ?? "",
      botId: automation?.botId ?? null,
      name: automation?.name ?? "",
      prompt: automation?.prompt ?? "",
      cron: automation?.cron ?? DEFAULT_CRON,
      timezone,
      enabled: automation?.enabled ?? true,
    },
  })
  const selectedChatId = useWatch({ control: form.control, name: "chatId" })
  const chat = chats.find((one) => one.id === selectedChatId)
  const [parts, setParts] = useState<ScheduleParts>(() =>
    partsOf(automation?.cron ?? DEFAULT_CRON)
  )

  function setSchedule(next: ScheduleParts) {
    setParts(next)
    if (next.repeat !== "custom") {
      form.setValue("cron", cronOf(next), {
        shouldDirty: true,
        shouldValidate: true,
      })
    }
  }

  async function onSubmit(values: AutomationInsert) {
    try {
      const result = automation
        ? await updateAutomation(automation.id, values)
        : await createAutomation(values)
      if (!result.ok) {
        toast.add({
          title: automation
            ? "Couldn't save the automation"
            : "Couldn't create the automation",
          description: result.error,
          type: "error",
        })
        return
      }
      toast.add({
        title: automation ? "Automation saved" : "Automation created",
        description: values.enabled
          ? `${values.name} runs on its schedule.`
          : `${values.name} is paused.`,
        type: "success",
      })
      onSaved()
    } catch {
      toast.add({
        title: "Couldn't save the automation",
        description: "Something went wrong. Please try again.",
        type: "error",
      })
    }
  }

  const chatItems = chats.map((one) => ({ value: one.id, label: one.title }))
  const botItems =
    chat?.members.map((bot) => ({ value: bot.id, label: bot.name })) ?? []
  const isSubmitting = form.formState.isSubmitting

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex flex-col gap-4"
    >
      <FieldGroup>
        <Controller
          name="name"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="automation-name">Name</FieldLabel>
              <Input
                {...field}
                id="automation-name"
                placeholder="Morning triage"
                autoComplete="off"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="chatId"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="automation-chat">Chat</FieldLabel>
              <Select
                items={chatItems}
                value={field.value}
                onValueChange={(next) => {
                  if (!next) return
                  field.onChange(next)
                  form.setValue("botId", null)
                }}
              >
                <SelectTrigger
                  id="automation-chat"
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                >
                  <SelectValue placeholder="Pick a chat" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {chats.map((one) => (
                      <SelectItem key={one.id} value={one.id}>
                        <ChatAvatar
                          seed={one.members[0]?.avatar ?? one.id}
                          className="size-5 rounded-sm"
                        />
                        {one.title}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        {chat?.kind === "group" && (
          <Controller
            name="botId"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="automation-bot">Bot</FieldLabel>
                <Select
                  items={botItems}
                  value={field.value ?? chat.members[0]?.id ?? null}
                  onValueChange={(next) => next && field.onChange(next)}
                >
                  <SelectTrigger
                    id="automation-bot"
                    className="w-full"
                    aria-invalid={fieldState.invalid}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {chat.members.map((bot) => (
                        <SelectItem key={bot.id} value={bot.id}>
                          <ChatAvatar
                            seed={bot.avatar}
                            className="size-5 rounded-sm"
                          />
                          {bot.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </Field>
            )}
          />
        )}
        <Controller
          name="prompt"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="automation-prompt">Message</FieldLabel>
              <Textarea
                {...field}
                id="automation-prompt"
                placeholder="Check the repository's open issues and summarize what changed since yesterday."
                rows={4}
                className="min-h-24"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="automation-repeat">Repeat</FieldLabel>
            <Select
              items={repeatItems}
              value={parts.repeat}
              onValueChange={(next) =>
                next && setSchedule({ ...parts, repeat: next })
              }
            >
              <SelectTrigger id="automation-repeat" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {repeatItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          {parts.repeat === "weekly" && (
            <Field>
              <FieldLabel htmlFor="automation-day">Day</FieldLabel>
              <Select
                items={dayItems}
                value={String(parts.day)}
                onValueChange={(next) =>
                  next && setSchedule({ ...parts, day: Number(next) })
                }
              >
                <SelectTrigger id="automation-day" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {dayItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          )}
          {parts.repeat === "hourly" && (
            <Field>
              <FieldLabel htmlFor="automation-minute">
                Minutes past the hour
              </FieldLabel>
              <Input
                id="automation-minute"
                type="number"
                min={0}
                max={59}
                value={Number(parts.time.slice(3))}
                onChange={(event) => {
                  const minute = Math.min(
                    59,
                    Math.max(0, Math.trunc(Number(event.target.value) || 0))
                  )
                  setSchedule({
                    ...parts,
                    time: `00:${String(minute).padStart(2, "0")}`,
                  })
                }}
              />
            </Field>
          )}
          {(parts.repeat === "daily" ||
            parts.repeat === "weekdays" ||
            parts.repeat === "weekly") && (
            <Field>
              <FieldLabel htmlFor="automation-time">Time</FieldLabel>
              <Input
                id="automation-time"
                type="time"
                value={parts.time}
                onChange={(event) =>
                  event.target.value &&
                  setSchedule({ ...parts, time: event.target.value })
                }
              />
            </Field>
          )}
        </div>
        {parts.repeat === "custom" && (
          <Controller
            name="cron"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="automation-cron">Cron</FieldLabel>
                <Input
                  {...field}
                  id="automation-cron"
                  className="font-mono"
                  autoComplete="off"
                  aria-invalid={fieldState.invalid}
                />
                <FieldDescription>
                  Minute, hour, day of the month, month, day of the week.
                </FieldDescription>
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </Field>
            )}
          />
        )}
        <Controller
          name="timezone"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="automation-timezone">Time zone</FieldLabel>
              <Select
                items={timezones.map((zone) => ({ value: zone, label: zone }))}
                value={field.value}
                onValueChange={(next) => next && field.onChange(next)}
              >
                <SelectTrigger
                  id="automation-timezone"
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {timezones.map((zone) => (
                      <SelectItem key={zone} value={zone}>
                        {zone}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="enabled"
          control={form.control}
          render={({ field }) => (
            <Field orientation="horizontal">
              <FieldContent>
                <FieldTitle>On</FieldTitle>
              </FieldContent>
              <Switch
                checked={field.value}
                onCheckedChange={field.onChange}
                aria-label="On"
              />
            </Field>
          )}
        />
      </FieldGroup>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting && <Spinner data-icon="inline-start" />}
          {automation ? "Save" : "Create"}
        </Button>
      </DialogFooter>
    </form>
  )
}
