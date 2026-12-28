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
- **Multi-user.** One instance serves many people, each with a private tracker. Sign-up is by invite.
- **Optional AI tailoring** through any OpenAI-compatible endpoint, such as CLIProxyAPI, Ollama or LiteLLM.
- **Small to run.** One Node process with SQLite and local files, or stateless replicas on PostgreSQL and S3-compatible
  storage in Kubernetes.

## Run it

### Docker

```sh
docker run -d --name jobtrail -p 3000:3000 -v jobtrail-data:/data \
  -e AUTH_SECRET="$(openssl rand -hex 32)" -e PUBLIC_URL=http://localhost:3000 \
  ghcr.io/salehihassen/jobtrail:main
```

The image runs as a non-root user and works with a read-only root filesystem. The SQLite database and uploaded files
live in `/data`. Images are built for amd64 and arm64 from `main` (`:main`, `:sha-<commit>`) and from version tags.

### Kubernetes (k3s)

Two kustomize setups live in [`deploy/kubernetes`](deploy/kubernetes):

- **`sqlite`**: one Pod with a 2 GiB volume. The smallest setup; k3s's default `local-path` storage works.
- **`postgres`**: two or more stateless replicas on PostgreSQL and an S3-compatible bucket, with a
  PodDisruptionBudget. Migrations take a lock, so replicas can start together.

```sh
kubectl create namespace jobtrail
kubectl -n jobtrail create secret generic jobtrail --from-literal=AUTH_SECRET="$(openssl rand -hex 32)"
# Set PUBLIC_URL in config.yaml and the host in ingress.yaml, then:
kubectl -n jobtrail apply -k deploy/kubernetes/sqlite
```

For your own cluster, make a kustomization that lists `deploy/kubernetes/sqlite` (or `postgres`) as a resource and
patches the ConfigMap, Ingress host and image tag. The `postgres` folder's kustomization lists the extra Secret keys.

### From source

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
| `CLIENT_IP_HEADERS` | `x-forwarded-for` | Comma-separated headers your proxy sets to the client's IP, used for sign-in rate limits. List only headers the proxy overwrites. |
| `TRUSTED_PROXIES` | | Comma-separated proxy IPs or CIDRs, needed when the IP header holds a chain of addresses. |
| `HOST`, `PORT` | `0.0.0.0`, `3000` | Where the server listens. |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | | Turn on AI tailoring through an OpenAI-compatible endpoint. |

Health checks: `/healthz` (the process is up) and `/readyz` (the database and storage answer).

Run it behind a reverse proxy that **overwrites** the client IP header. Exposed directly, anyone can send a made-up
`X-Forwarded-For` to dodge sign-in rate limits, and honest visitors share one limit. Traefik (k3s's default) and Caddy
overwrite `X-Forwarded-For` by default. On nginx, add `proxy_set_header X-Real-IP $remote_addr;` and set
`CLIENT_IP_HEADERS=x-real-ip`; nginx's usual `$proxy_add_x_forwarded_for` appends to what the client sent. If the
header holds a chain of proxies, list them in `TRUSTED_PROXIES`.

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

## Development

```sh
pnpm typecheck   # TypeScript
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
