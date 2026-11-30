# AI Team

Build a team of AI agents that each get their own computer. Give every bot a job, a model and a sandbox on the operating system you choose, then put them in group chats where they split work, share files, call each other's servers and keep to rules they write themselves. Point a chat at a GitHub repository and its bots work on a branch of their own, which you review, push and turn into a pull request. Schedule work to run on its own, and watch what every sandbox is doing as it happens.

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![shadcn/ui](https://img.shields.io/badge/shadcn%2Fui-Base_UI-000000?logo=shadcnui&logoColor=white)
![AI SDK](https://img.shields.io/badge/AI_SDK-7-000000?logo=vercel&logoColor=white)
![Trigger.dev](https://img.shields.io/badge/Trigger.dev-4-6C47FF)
![Daytona](https://img.shields.io/badge/Daytona-sandboxes-1F1F1F)
![Neon](https://img.shields.io/badge/Neon-Postgres_%2B_AI_Gateway-00E599?logo=postgresql&logoColor=white)
![Drizzle ORM](https://img.shields.io/badge/Drizzle-ORM-C5F74F?logo=drizzle&logoColor=black)
![Clerk](https://img.shields.io/badge/Clerk-auth-6C47FF?logo=clerk&logoColor=white)
![Vercel Blob](https://img.shields.io/badge/Vercel-Blob-000000?logo=vercel&logoColor=white)
![Rive](https://img.shields.io/badge/Rive-8--bit_characters-1D1D1D)
![Zod](https://img.shields.io/badge/Zod-4-3E67B1?logo=zod&logoColor=white)
![Octokit](https://img.shields.io/badge/Octokit-GitHub_API-181717?logo=github&logoColor=white)

![A group chat working on a GitHub repository, with each bot's working tree above the composer](docs/screenshots/group-chat.png)

## What it does

**Bots with their own computers.** Every bot has a name, a job, instructions, a model and a [Daytona](https://www.daytona.io/) sandbox made with it. You pick the sandbox's operating system and size when you create the bot, and can change both later:

| System       | Notes                                                  |
| ------------ | ------------------------------------------------------ |
| Debian 13    | Daytona's image, with a desktop the bot can drive      |
| Ubuntu 24.04 | Official image with Python, git and curl, runs as root |
| Fedora 41    | Official image with Python, git and curl, runs as root |
| Alpine 3.21  | Official image with Python, git and curl, runs as root |

Sizes are Small (1 vCPU, 1 GiB), Medium (2 vCPU, 4 GiB) and Large (4 vCPU, 8 GiB). Each sandbox also has its own internet policy (open, an allowlist of domains, or none) and stops and archives itself when idle.

**Any model, any time.** Pick a bot's model when you create it, in its settings, or from the composer mid-conversation. Claude, GPT and Gemini models all run through the Neon AI Gateway.

**Group chats that run themselves.** Groups have roles, a constitution, a moderator bot, votes, delegated tasks, handoffs and an autopilot that lets bots carry on together within your limits.

**One sandbox, many, or a mix.** For each group, choose how its bots use sandboxes:

- **Each its own**: every bot works in its own sandbox.
- **All share one**: the group gets one sandbox on the system and size you pick, and everyone works in it.
- **Mixed**: set up shared sandboxes and place each bot in one of them or in its own.

Bots in different sandboxes still work together. They send and fetch files and folders between sandboxes, and reach a server another bot runs through a signed link, so one bot's API can call another's.

**A repository and a branch for every chat.** Connect a GitHub repository to a chat. Each sandbox its bots work in gets its own clone, on a branch made for that chat, so chats never trip over each other's work. Each bot's working tree sits at the top of the composer: its branch, the lines it changed, and a dot when something isn't committed. The Repository sheet shows the branch's commits, every changed file and its diff, and lets you commit what's left, push, and open a pull request.

**GitHub, connected once.** Add a fine-grained GitHub token and your bots push and open pull requests without you pasting credentials into a chat. It's stored encrypted and never shown to your bots: their git calls use it for them. With the "Pushing code" approval on, bots still ask before they push.

**Automations.** Have a bot do something on a schedule, such as a morning report or a nightly check of the repository: every hour, every day, on weekdays, once a week, or any cron expression, in your time zone. Each run posts its message in the chat for the bot to answer, and the Automations page shows the next run, the last one and its answer. Runs stop at your spend limits.

**Live compute monitor.** The Sandboxes page, and a sheet in every chat, show each sandbox's CPU, memory and disk as it runs, with a trend of the last couple of minutes, what it costs an hour, and totals across all of them. Meters turn yellow, then red, as a sandbox fills up.

**Memory management.** See the processes using a sandbox's memory and end the ones you don't need, resize a sandbox's vCPUs and memory, or start, stop and restart it.

**And more.**

- Bots keep versioned memory of their own, plus a memory each group shares.
- A knowledge base with hybrid search, versions, conflict detection and cited answers.
- Approvals for risky actions, spend limits, a timeline of everything that happened, and metrics.
- 8-bit Rive characters that react to the chat and play games while they wait.
- Light and dark themes.

## Screenshots

| Live sandbox monitor                              | Dark theme                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------- |
| ![Sandboxes page](docs/screenshots/sandboxes.png) | ![Sandboxes page in dark mode](docs/screenshots/sandboxes-dark.png) |

| A chat's branch, its changes and diff                | Automations                                           |
| ---------------------------------------------------- | ----------------------------------------------------- |
| ![Repository sheet](docs/screenshots/repository.png) | ![Automations page](docs/screenshots/automations.png) |

| Sandboxes in a group                                                             | A bot's model, system and size                     |
| -------------------------------------------------------------------------------- | -------------------------------------------------- |
| ![Group settings with a mixed arrangement](docs/screenshots/group-sandboxes.png) | ![New bot dialog](docs/screenshots/bot-dialog.png) |

![Each bot's working tree in the composer](docs/screenshots/working-trees.png)

![Processes using a sandbox's memory](docs/screenshots/processes.png)

## How it works

```mermaid
flowchart LR
  Browser["Next.js app<br/>pages, server actions, live monitor"] -->|"chat stream"| Agent["Trigger.dev chat agent<br/>one durable run per chat"]
  Browser -->|"usage, resize, processes"| Daytona[("Daytona sandboxes")]
  Agent -->|"sandbox and team tools"| Daytona
  Agent -->|"models"| Gateway["Neon AI Gateway"]
  Agent -->|"pull requests"| GitHub["GitHub<br/>Octokit"]
  Browser -->|"push, pull requests"| GitHub
  Schedules["Trigger.dev schedules"] -->|"automation runs"| Agent
  Browser --> DB[("Postgres<br/>Drizzle ORM")]
  Agent --> DB
  Browser --> Blob["Vercel Blob<br/>uploads"]
```

- Each chat is one durable Trigger.dev run. A turn resolves which bot answers, gives it the tools of the sandbox it works in during that chat, and streams the answer back.
- A bot's own sandbox lives in the `sandboxes` table with its settings. A group's shared sandboxes do too, and each membership records which sandbox the bot uses in that group.
- The monitor polls `/api/sandboxes/metrics`, which reads each sandbox's latest usage from Daytona without waking a stopped one.
- A chat's repository is cloned into `~/<repo>-<chat>` in each sandbox its bots use, on the chat's branch. The composer reads each working tree after every answer, from running sandboxes only.
- Each automation is a Trigger.dev schedule on the `run-automation` task. A run sends its message into the chat's session, as the user would, and reads the outcome from the turn ledger.

## Getting started

You need Node.js 24 and accounts with Neon, Trigger.dev, Daytona, Clerk and Vercel Blob.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Put these in `.env` and `.env.local`:

   | Variable                                                | For                             |
   | ------------------------------------------------------- | ------------------------------- |
   | `DATABASE_URL`, `DATABASE_URL_UNPOOLED`                 | Postgres (pooled and direct)    |
   | `NEON_AI_GATEWAY_BASE_URL`, `NEON_AI_GATEWAY_TOKEN`     | Models                          |
   | `TRIGGER_SECRET_KEY`                                    | The chat agent                  |
   | `DAYTONA_API_KEY`, `DAYTONA_API_URL`                    | Sandboxes (the URL is optional) |
   | `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Sign-in                         |
   | `BLOB_READ_WRITE_TOKEN`                                 | File uploads                    |
   | `ENCRYPTION_KEY`                                        | Encrypting GitHub tokens        |

3. Create the database. The knowledge base's vector index needs Neon's `lakebase_vector` extension, which `drizzle-kit push` can't create, so run this once first:

   ```sql
   CREATE EXTENSION IF NOT EXISTS lakebase_vector CASCADE;
   ```

   Then push the schema:

   ```bash
   npm run db:push
   ```

   `ENCRYPTION_KEY` is any random string of 32 characters or more, such as the output of `openssl rand -hex 32`. Set the same value in Trigger.dev's environment variables, since the agent worker pushes for your bots.

4. Run the app and the agent worker side by side:

   ```bash
   npm run dev
   npx trigger.dev@4.8.5 dev
   ```

### Daytona notes

- Resizing a running sandbox has to be turned on for your Daytona organization. Until it is, the app shows Daytona's refusal and changes nothing.
- Network allowlists need Daytona's Tier 3 or higher.
- Linux VM and Windows sandboxes aren't offered, because they aren't available in every Daytona region.

## Project structure

| Path           | What's there                                             |
| -------------- | -------------------------------------------------------- |
| `app/`         | Pages, including `/sandboxes`, and the API routes        |
| `actions/`     | Server actions for bots, groups, sandboxes and the rest  |
| `components/`  | UI, including the sandbox monitor, controls and pickers  |
| `trigger/`     | The chat agent, its prompt, sandbox tools and team tools |
| `lib/`         | Sandbox OS catalog, Daytona client, models, budgets      |
| `db/schema.ts` | The Drizzle schema and the forms' validation schemas     |
| `rive/`        | The generator for the 8-bit characters                   |

## Scripts

| Command             | Does                         |
| ------------------- | ---------------------------- |
| `npm run dev`       | Start the app                |
| `npm run build`     | Build for production         |
| `npm run lint`      | Lint                         |
| `npm run typecheck` | Type-check                   |
| `npm run db:push`   | Apply the schema to Postgres |
