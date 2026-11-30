"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import { PlusIcon, ShuffleIcon, Trash2Icon } from "lucide-react"
import { nanoid } from "nanoid"
import { Controller, useForm, useWatch } from "react-hook-form"

import { createBot, deleteBot, updateBot } from "@/actions/bot"
import { ChatAvatar } from "@/components/chat-avatar"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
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
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { toast } from "@/components/ui/toast"
import { ModelSelectorLogo } from "@/components/ai-elements/model-selector"
import { OsSelect, SizeToggle } from "@/components/sandbox-pickers"
import {
  botInsertSchema,
  type Bot,
  type BotInsert,
  type SandboxSettings,
} from "@/db/schema"
import { DEFAULT_MODEL, getModel, MODELS, PROVIDER_NAMES } from "@/lib/models"
import { DEFAULT_SANDBOX_OS, SANDBOX_OS, SANDBOX_SIZES } from "@/lib/sandbox-os"
import {
  NETWORK_POLICIES,
  SANDBOX_DEFAULTS,
  type NetworkPolicy,
} from "@/lib/sandbox-policy"

// One click fills in the job and how to go about it.
const templates = [
  {
    job: "Research assistant",
    instructions:
      "Answer briefly, cite sources, and ask before running anything destructive.",
  },
  {
    job: "Code reviewer",
    instructions:
      "Look for bugs first, then readability. Quote the lines you mean and suggest a fix.",
  },
  {
    job: "Writing editor",
    instructions:
      "Tighten the prose without changing its meaning, and explain each change in one line.",
  },
  {
    job: "Tutor",
    instructions:
      "Teach step by step, ask a question before giving the answer, and check understanding at the end.",
  },
]

// What the edit dialog reads and writes: the bot, and its own sandbox's
// settings.
type EditableBot = Pick<
  Bot,
  "id" | "name" | "avatar" | "job" | "instructions" | "model"
> & {
  settings: SandboxSettings | null
}

const small = SANDBOX_SIZES.small

const providers = [...new Set(MODELS.map((model) => model.provider))]
const modelItems = MODELS.map((model) => ({
  value: model.id,
  label: model.name,
}))

type BotDialogProps = {
  // Pass a bot to edit it; leave it out to create a new one.
  bot?: EditableBot
  // What opens the dialog. Defaults to a "Create a new bot" button.
  trigger?: React.ReactElement
  // Pass `open` to control the dialog from elsewhere, such as a menu item.
  // No trigger is rendered then.
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function BotDialog({
  bot,
  trigger,
  open,
  onOpenChange,
}: BotDialogProps) {
  const [ownOpen, setOwnOpen] = useState(false)
  const controlled = open !== undefined
  const isOpen = controlled ? open : ownOpen

  function setOpen(next: boolean) {
    if (!controlled) setOwnOpen(next)
    onOpenChange?.(next)
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {!controlled &&
        (trigger ? (
          <DialogTrigger render={trigger} />
        ) : (
          <DialogTrigger render={<Button variant="outline" />}>
            <PlusIcon data-icon="inline-start" />
            Create a new bot
          </DialogTrigger>
        ))}
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{bot ? "Edit bot" : "New bot"}</DialogTitle>
          <DialogDescription>
            {bot
              ? "Change its face, its name, or the job it does."
              : "Give it a face, a name, and a job to do."}
          </DialogDescription>
        </DialogHeader>
        <BotForm bot={bot} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

function BotForm({ bot, onSaved }: { bot?: EditableBot; onSaved: () => void }) {
  const [initialAvatar] = useState(() => bot?.avatar ?? nanoid())

  // The dialog unmounts its content when closed, so every open starts
  // from the bot as it is now.
  const form = useForm({
    resolver: zodResolver(botInsertSchema),
    defaultValues: {
      name: bot?.name ?? "",
      avatar: initialAvatar,
      job: bot?.job ?? "",
      instructions: bot?.instructions ?? "",
      model: bot?.model ?? DEFAULT_MODEL,
      sandbox: {
        os: bot?.settings?.os ?? DEFAULT_SANDBOX_OS,
        cpu: bot?.settings?.cpu ?? small.cpu,
        memory: bot?.settings?.memory ?? small.memory,
        disk: bot?.settings?.disk ?? small.disk,
        networkPolicy: bot?.settings?.networkPolicy ?? "default",
        allowedDomains: bot?.settings?.allowedDomains ?? "",
        autoStopMinutes:
          bot?.settings?.autoStopMinutes ?? SANDBOX_DEFAULTS.autoStopMinutes,
        autoArchiveDays:
          bot?.settings?.autoArchiveDays ?? SANDBOX_DEFAULTS.autoArchiveDays,
      },
    },
  })
  const networkPolicy = useWatch({
    control: form.control,
    name: "sandbox.networkPolicy",
  })
  const os = useWatch({ control: form.control, name: "sandbox.os" })
  const [cpu, memory, disk] = useWatch({
    control: form.control,
    name: ["sandbox.cpu", "sandbox.memory", "sandbox.disk"],
  })
  const switchingOs = Boolean(bot?.settings && os !== bot.settings.os)

  async function onSubmit(values: BotInsert) {
    try {
      if (bot) {
        const {
          bot: saved,
          networkError,
          resizeError,
          replaced,
        } = await updateBot(bot.id, values)
        toast.add(
          resizeError
            ? {
                title: "Saved, but the sandbox wasn't resized",
                description: resizeError,
                type: "warning",
              }
            : networkError
              ? {
                  title: "Saved, but the network setting didn't apply",
                  description: networkError,
                  type: "warning",
                }
              : {
                  title: "Changes saved",
                  description: replaced
                    ? `${saved.name} has a new ${SANDBOX_OS[values.sandbox.os ?? DEFAULT_SANDBOX_OS].name} sandbox.`
                    : `${saved.name} is up to date.`,
                  type: "success",
                }
        )
      } else {
        const created = await createBot(values)
        toast.add({
          title: "Bot created",
          description: `${created.name} is ready to work.`,
          type: "success",
        })
      }
      onSaved()
    } catch {
      toast.add({
        title: bot ? "Couldn't save the changes" : "Couldn't create the bot",
        description: "Something went wrong. Please try again.",
        type: "error",
      })
    }
  }

  function applyTemplate(template: (typeof templates)[number]) {
    const options = { shouldDirty: true, shouldValidate: true }
    form.setValue("job", template.job, options)
    form.setValue("instructions", template.instructions, options)
  }

  const isSubmitting = form.formState.isSubmitting

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex flex-col gap-4"
    >
      {/* Templates are a starting point; on an existing bot they'd only
          overwrite its job and instructions. */}
      {!bot && (
        <div
          role="group"
          aria-label="Start from a template"
          className="flex flex-wrap gap-2"
        >
          {templates.map((template) => (
            <Button
              key={template.job}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyTemplate(template)}
            >
              {template.job}
            </Button>
          ))}
        </div>
      )}
      <FieldGroup>
        <Controller
          name="avatar"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field orientation="horizontal" data-invalid={fieldState.invalid}>
              <ChatAvatar
                seed={field.value ?? initialAvatar}
                animated="hover"
                className="size-10 rounded-lg"
              />
              <FieldContent>
                <FieldTitle>Face</FieldTitle>
                <FieldDescription>
                  Shuffle until you find one you like.
                </FieldDescription>
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </FieldContent>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => field.onChange(nanoid())}
              >
                <ShuffleIcon data-icon="inline-start" />
                Shuffle
              </Button>
            </Field>
          )}
        />
        <Controller
          name="name"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="bot-name">Name</FieldLabel>
              <Input
                {...field}
                id="bot-name"
                placeholder="Ada"
                autoComplete="off"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="job"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="bot-job">Job</FieldLabel>
              <Input
                {...field}
                id="bot-job"
                placeholder="Research assistant"
                autoComplete="off"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="instructions"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="bot-instructions">
                How it should work
              </FieldLabel>
              <Textarea
                {...field}
                value={field.value ?? ""}
                id="bot-instructions"
                placeholder="Answer briefly, cite sources, and ask before running anything destructive."
                rows={4}
                className="min-h-24"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="model"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="bot-model">Model</FieldLabel>
              <Select
                items={modelItems}
                value={field.value ?? DEFAULT_MODEL}
                onValueChange={(next) => next && field.onChange(next)}
              >
                <SelectTrigger
                  id="bot-model"
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                >
                  <SelectValue>
                    {(value: string) => {
                      const model = getModel(value)
                      return (
                        <>
                          <ModelSelectorLogo provider={model.provider} />
                          {model.name}
                        </>
                      )
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {providers.map((provider) => (
                    <SelectGroup key={provider}>
                      <SelectLabel>{PROVIDER_NAMES[provider]}</SelectLabel>
                      {MODELS.filter(
                        (model) => model.provider === provider
                      ).map((model) => (
                        <SelectItem key={model.id} value={model.id}>
                          <ModelSelectorLogo provider={model.provider} />
                          {model.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <FieldSet>
          <FieldLegend>Sandbox</FieldLegend>
          <Controller
            name="sandbox.os"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="bot-os">Operating system</FieldLabel>
                <OsSelect
                  id="bot-os"
                  value={field.value ?? DEFAULT_SANDBOX_OS}
                  onChange={field.onChange}
                  invalid={fieldState.invalid}
                />
                {switchingOs ? (
                  <FieldDescription>
                    Switching replaces the sandbox, and its files are lost.
                  </FieldDescription>
                ) : (
                  !SANDBOX_OS[field.value ?? DEFAULT_SANDBOX_OS].desktop && (
                    <FieldDescription>
                      Only Debian has a desktop.
                    </FieldDescription>
                  )
                )}
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </Field>
            )}
          />
          <Controller
            name="sandbox.cpu"
            control={form.control}
            render={({ fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel>Size</FieldLabel>
                <SizeToggle
                  value={{
                    cpu: cpu ?? small.cpu,
                    memory: memory ?? small.memory,
                    disk: disk ?? small.disk,
                  }}
                  onChange={(size) => {
                    const options = { shouldDirty: true, shouldValidate: true }
                    form.setValue("sandbox.cpu", size.cpu, options)
                    form.setValue("sandbox.memory", size.memory, options)
                    form.setValue("sandbox.disk", size.disk, options)
                  }}
                  invalid={fieldState.invalid}
                />
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </Field>
            )}
          />
          <Controller
            name="sandbox.networkPolicy"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel>Internet</FieldLabel>
                <ToggleGroup
                  value={[field.value ?? "default"]}
                  onValueChange={(value) =>
                    value[0] && field.onChange(value[0])
                  }
                  variant="outline"
                  size="sm"
                  spacing={0}
                  aria-invalid={fieldState.invalid}
                >
                  {(Object.keys(NETWORK_POLICIES) as NetworkPolicy[]).map(
                    (policy) => (
                      <ToggleGroupItem key={policy} value={policy}>
                        {NETWORK_POLICIES[policy]}
                      </ToggleGroupItem>
                    )
                  )}
                </ToggleGroup>
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </Field>
            )}
          />
          {networkPolicy === "domains" && (
            <Controller
              name="sandbox.allowedDomains"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="bot-domains">Domains</FieldLabel>
                  <Input
                    {...field}
                    value={field.value ?? ""}
                    id="bot-domains"
                    placeholder="github.com, *.npmjs.org"
                    autoComplete="off"
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid && (
                    <FieldError errors={[fieldState.error]} />
                  )}
                </Field>
              )}
            />
          )}
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Controller
              name="sandbox.autoStopMinutes"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="bot-auto-stop">
                    Stop when idle (minutes)
                  </FieldLabel>
                  <Input
                    id="bot-auto-stop"
                    name={field.name}
                    ref={field.ref}
                    onBlur={field.onBlur}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={field.value ?? ""}
                    onChange={(event) =>
                      field.onChange(event.target.valueAsNumber)
                    }
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid && (
                    <FieldError errors={[fieldState.error]} />
                  )}
                </Field>
              )}
            />
            <Controller
              name="sandbox.autoArchiveDays"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="bot-auto-archive">
                    Archive when stopped (days)
                  </FieldLabel>
                  <Input
                    id="bot-auto-archive"
                    name={field.name}
                    ref={field.ref}
                    onBlur={field.onBlur}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={field.value ?? ""}
                    onChange={(event) =>
                      field.onChange(event.target.valueAsNumber)
                    }
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid && (
                    <FieldError errors={[fieldState.error]} />
                  )}
                </Field>
              )}
            />
          </FieldGroup>
        </FieldSet>
      </FieldGroup>
      <DialogFooter>
        {bot && <DeleteBotButton bot={bot} />}
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting && <Spinner data-icon="inline-start" />}
          {bot ? "Save changes" : "Create bot"}
        </Button>
      </DialogFooter>
    </form>
  )
}

// Deleting can't be undone and takes the bot's chat with it, so it asks
// first. The confirmation stays open, with its buttons disabled, until the
// delete finishes.
function DeleteBotButton({ bot }: { bot: EditableBot }) {
  const router = useRouter()
  const [isDeleting, startTransition] = useTransition()

  function handleDelete() {
    startTransition(async () => {
      try {
        await deleteBot(bot.id)
      } catch {
        toast.add({
          title: "Couldn't delete the bot",
          description: "Something went wrong. Please try again.",
          type: "error",
        })
        return
      }
      toast.add({
        title: "Bot deleted",
        description: `${bot.name} and its chat are gone.`,
        type: "success",
      })
      // The chat this was opened from no longer exists. Inside the same
      // transition, so the deleted chat's page never shows in between.
      router.replace("/")
    })
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button type="button" variant="destructive" className="sm:mr-auto" />
        }
      >
        <Trash2Icon data-icon="inline-start" />
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20 dark:text-destructive">
            <Trash2Icon />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete {bot.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Your chat with {bot.name} goes too. This can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={isDeleting}
            onClick={handleDelete}
          >
            {isDeleting && <Spinner data-icon="inline-start" />}
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
