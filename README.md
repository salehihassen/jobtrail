# Jobtrail

[![CI](https://github.com/salehihassen/jobtrail/actions/workflows/ci.yml/badge.svg)](https://github.com/salehihassen/jobtrail/actions/workflows/ci.yml)

A self-hosted job application tracker. Every application you send, and where it stands.

- **A board, a list and a timeline.** Move applications from saved to offer by dragging, with the stage menu, or with
  `[` and `]`. Each one keeps the date it reached every stage, and saved postings can be ranked high, medium or low.
- **The resume you applied with.** Attach the PDF you sent, or keep Markdown resumes here: a base copy plus a version
  tailored to each role, edited beside a preview of the printed pages (Letter or A4), so you can see whether it fits on one page before you
  export. Every line break is kept, and `<!-- comments -->` (Ctrl/⌘+/ for lines, Ctrl/⌘+Shift+/ for a block) stay out of the PDF and AI tailoring.
- **Agent first.** An MCP endpoint and a REST API (with an OpenAPI spec) let Claude Code and other agents, scripts and a
  browser extension triage postings, add notes, update stages and save tailored resumes. One account can hold any
  number of keys, one per machine or client.
- **A browser extension** for Chrome and Firefox saves the posting you're looking at, fills application forms from your
  profile and saved answers, and records an application when you submit it on Greenhouse, Lever, Ashby or Workday.
- **Multi-user.** One instance serves many people, each with a private tracker. Sign-up is by invite.
- **Optional AI tailoring** through any OpenAI-compatible endpoint, such as CLIProxyAPI, Ollama or LiteLLM.
- **Small to run.** One Node process with SQLite and local files, or stateless replicas on PostgreSQL and S3-compatible
  storage in Kubernetes.

## Run it

Requires Node 24 or later and pnpm.

```sh
pnpm install
pnpm build
AUTH_SECRET="$(openssl rand -hex 32)" PUBLIC_URL=http://localhost:3000 pnpm start
```

Open the address and create the first account; it becomes the admin. After that, people join with invite links an admin
creates under **Settings → People** (or set `ALLOW_SIGNUP=true` to let anyone sign up). Every account has its own private
tracker: admins manage who has an account but can't see anyone's applications, resumes or files.

For development, `pnpm dev` serves the app with hot reload on port 3000.

## Configuration

| Variable | Default | |
| --- | --- | --- |
| `PUBLIC_URL` | `http://localhost:3000` | The address people open; also the sign-in origin. |
| `AUTH_SECRET` | (required in production) | At least 32 random characters. |
| `DATABASE_URL` | `sqlite:./data/jobtrail.db` | Or `postgres://user:pass@host/db` (PostgreSQL 14 or later). Migrations run at start. |
| `STORAGE_DRIVER` | `local` | `s3` for any S3-compatible bucket (Garage, MinIO, R2, AWS). |
| `STORAGE_DIR` | `./data/files` | Where `local` storage keeps uploads. |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | | Required when `STORAGE_DRIVER=s3`. |
| `MAX_UPLOAD_MB` | `10` | Largest file people can attach. |
| `ALLOW_SIGNUP` | `false` | Let anyone sign up, not only people with an invite. |
| `TRUSTED_ORIGINS` | | Comma-separated extra origins allowed to sign in, such as a browser extension's. |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | | Turn on AI tailoring through an OpenAI-compatible endpoint. |

Health checks: `/healthz` (the process is up) and `/readyz` (the database and storage answer).

## Agents

Jobtrail is built to be worked by your own agent. The **Agents** page creates a key and gives you one command:

```sh
claude mcp add --scope user --transport http jobtrail https://jobs.example.com/mcp \
  --header "Authorization: Bearer jt_…"
```

The MCP server's tools are the verbs of a job search: `get_overview`, `search_applications`, `get_application`,
`track_application`, `update_application` (stage, priority, archive), `add_note`, `prioritize_applications`,
`get_profile`, `list_resumes`, `get_resume`, `save_tailored_resume` and `update_tailored_resume`. Reads are marked
read-only, and nothing an agent can call deletes data. Agents append signed notes instead of rewriting yours, and can
change tailored resumes but never your base ones.

Ready-made workflows are served as MCP prompts, so in Claude Code they're slash commands:

| Command | What it does |
| --- | --- |
| `/mcp__jobtrail__triage` | Ranks untriaged saved postings against your resume and profile, then sets priorities once you agree. |
| `/mcp__jobtrail__tailor_resume <application>` | Drafts a one-page tailored resume and links you to it. |
| `/mcp__jobtrail__prepare_application <application>` | Resume, drafted answers and a checklist; marks it applied after you confirm. |
| `/mcp__jobtrail__review_pipeline` | What moved, what went quiet, and suggested follow-ups. |
| `/mcp__jobtrail__debrief <application>` | Turns how a call went into a note and updates the stage. |

Or just ask in plain words. Everything an agent changes is logged under its key's name and shown on the Agents page and
on each application.

Create a separate key for each machine and client, such as "Claude Code on laptop" and "Firefox on desktop". They all
reach the same account, each has its own rate limit (600 requests a minute), and revoking one leaves the others working.
Every key has full access to the account, so revoke a key when you stop using a device.

Scripts and the browser extension use the REST API with the same keys; sending the same posting again updates it
instead of duplicating it:

```sh
curl https://jobs.example.com/api/v1/applications/capture \
  -H "Authorization: Bearer jt_…" -H "Content-Type: application/json" \
  -d '{"company":"Acme","title":"Engineer","url":"https://jobs.example.com/123","status":"applied"}'
```

The full API is described at `/api/v1/openapi.json`.

## Browser extension

The extension in [`extension/`](extension) works in Chrome, Edge and Firefox (140 or later) from the same files, with no
build step.

1. **Install it.** In Chrome or Edge, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and
   pick the `extension` folder. In Firefox, open `about:debugging#/runtime/this-firefox` and choose **Load Temporary
   Add-on** (pick `extension/manifest.json`); for a permanent install, sign it as an unlisted add-on on
   addons.mozilla.org. Every CI run also attaches the packaged `jobtrail-extension.zip`.
2. **Connect it.** Its settings page opens on install. Create a key on the **Agents** page (one per browser, such as
   "Firefox on laptop") and paste your Jobtrail address and the key.
3. **Use it.** On a job posting, click the toolbar button to save it (company, role and location are read from the
   page; edit them first if you like) or to **Autofill** the application form. Filled fields are outlined in green and
   nothing is submitted for you. When you submit an application on Greenhouse, Lever, Ashby or Workday it's added as
   applied and the toolbar icon shows ✓; turn that off in the extension's settings.

The extension talks only to your Jobtrail. It reads a page when you click its button, or on the four sites above when
you submit an application.

## Development

```sh
pnpm typecheck   # TypeScript, and the extension's JavaScript
pnpm check       # Biome lint and format check
pnpm test        # Vitest: tracker, documents, REST and MCP, people and keys
pnpm build       # Production build into .output/
```

Tests use a throwaway SQLite database by default. To run them on PostgreSQL instead, point `TEST_POSTGRES_URL` at a
server where the tests can create databases; each test file gets its own, dropped afterward:

```sh
docker run -d --rm --name jobtrail-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:18-alpine
TEST_POSTGRES_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm test
```

Stack: TanStack Start (React 19, file-based routes, server functions), Tailwind CSS 4, Better Auth, Kysely on
`node:sqlite` or `pg`.

GitHub Actions runs the same checks on every pull request and every push to `main`, and runs the tests a second time
on PostgreSQL 14 and 18.
