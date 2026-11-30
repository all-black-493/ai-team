"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"

import { connectGithub, disconnectGithub } from "@/actions/github"
import { Alert, AlertDescription } from "@/components/ui/alert"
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  githubConnectionSchema,
  type GithubConnectionInsert,
} from "@/db/schema"
import type { GithubStatus } from "@/queries/github"

const TOKEN_URL =
  "https://github.com/settings/personal-access-tokens/new?description=AI+Team&contents=write&pull_requests=write"

export function GithubDialog({
  status,
  trigger,
  open,
  onOpenChange,
}: {
  status: GithubStatus | null
  trigger?: React.ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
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
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>GitHub</DialogTitle>
          <DialogDescription>
            Lets your bots push their chats&apos; branches and open pull
            requests.
          </DialogDescription>
        </DialogHeader>
        {!status?.available ? (
          <Alert>
            <AlertDescription>
              Set ENCRYPTION_KEY on the server, and in Trigger.dev, to a random
              string of at least 32 characters first.
            </AlertDescription>
          </Alert>
        ) : status.login ? (
          <Connected login={status.login} onDone={() => setOpen(false)} />
        ) : (
          <TokenForm onSaved={() => setOpen(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Connected({ login, onDone }: { login: string; onDone: () => void }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function disconnect() {
    startTransition(async () => {
      const result = await disconnectGithub().catch(() => null)
      if (!result?.ok) {
        toast.add({
          title: "Couldn't disconnect GitHub",
          description:
            result?.error ?? "Something went wrong. Please try again.",
          type: "error",
        })
        return
      }
      toast.add({ title: "GitHub disconnected", type: "success" })
      router.refresh()
      onDone()
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        Connected as <span className="font-mono">{login}</span>.
      </p>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Close
        </DialogClose>
        <Button
          type="button"
          variant="destructive"
          disabled={pending}
          onClick={disconnect}
        >
          {pending && <Spinner data-icon="inline-start" />}
          Disconnect
        </Button>
      </DialogFooter>
    </div>
  )
}

function TokenForm({ onSaved }: { onSaved: () => void }) {
  const router = useRouter()
  const form = useForm({
    resolver: zodResolver(githubConnectionSchema),
    defaultValues: { token: "" },
  })

  async function onSubmit(values: GithubConnectionInsert) {
    try {
      const result = await connectGithub(values)
      if (!result.ok) {
        form.setError("token", { message: result.error })
        return
      }
      toast.add({
        title: "GitHub connected",
        description: `Connected as ${result.value.login}.`,
        type: "success",
      })
      router.refresh()
      onSaved()
    } catch {
      toast.add({
        title: "Couldn't connect GitHub",
        description: "Something went wrong. Please try again.",
        type: "error",
      })
    }
  }

  const isSubmitting = form.formState.isSubmitting

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex flex-col gap-4"
    >
      <FieldGroup>
        <Controller
          name="token"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="github-token">Access token</FieldLabel>
              <Input
                {...field}
                id="github-token"
                type="password"
                autoComplete="off"
                placeholder="github_pat_…"
                aria-invalid={fieldState.invalid}
              />
              <FieldDescription>
                A{" "}
                <a href={TOKEN_URL} target="_blank" rel="noreferrer">
                  fine-grained token
                </a>{" "}
                with read and write access to contents and pull requests.
                It&apos;s stored encrypted.
              </FieldDescription>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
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
          Connect
        </Button>
      </DialogFooter>
    </form>
  )
}
