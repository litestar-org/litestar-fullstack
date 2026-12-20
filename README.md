<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/litestar-org/branding/main/assets/Branding%20-%20SVG%20-%20Transparent/Fullstack%20-%20Banner%20-%20Inline%20-%20Dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/litestar-org/branding/main/assets/Branding%20-%20SVG%20-%20Transparent/Fullstack%20-%20Banner%20-%20Inline%20-%20Light.svg">
  <img alt="Litestar Fullstack" src="https://raw.githubusercontent.com/litestar-org/branding/main/assets/Branding%20-%20SVG%20-%20Transparent/Fullstack%20-%20Banner%20-%20Inline%20-%20Light.svg" width="620">
</picture>

<p><strong>A reference application for building a full-stack product with <a href="https://litestar.dev/">Litestar</a> and React. PostgreSQL is the only service it needs.</strong></p>

<p>
  <a href="https://github.com/litestar-org/litestar-fullstack/actions/workflows/ci.yaml"><img alt="CI" src="https://github.com/litestar-org/litestar-fullstack/actions/workflows/ci.yaml/badge.svg"></a>
  <a href="https://sonarcloud.io/summary/overall?id=litestar-org_litestar-fullstack"><img alt="Quality Gate" src="https://sonarcloud.io/api/project_badges/measure?project=litestar-org_litestar-fullstack&metric=alert_status"></a>
  <a href="https://sonarcloud.io/summary/overall?id=litestar-org_litestar-fullstack"><img alt="Maintainability" src="https://sonarcloud.io/api/project_badges/measure?project=litestar-org_litestar-fullstack&metric=sqale_rating"></a>
  <a href="https://sonarcloud.io/summary/overall?id=litestar-org_litestar-fullstack"><img alt="Reliability" src="https://sonarcloud.io/api/project_badges/measure?project=litestar-org_litestar-fullstack&metric=reliability_rating"></a>
  <a href="https://sonarcloud.io/summary/overall?id=litestar-org_litestar-fullstack"><img alt="Security" src="https://sonarcloud.io/api/project_badges/measure?project=litestar-org_litestar-fullstack&metric=security_rating"></a>
  <a href="https://github.com/litestar-org/litestar-fullstack/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-202235?labelColor=0b0d14"></a>
  <a href="https://discord.gg/litestar"><img alt="Discord" src="https://img.shields.io/badge/discord-Litestar-5865F2?labelColor=0b0d14&logo=discord&logoColor=white"></a>
</p>

<p>
  <a href="https://docs.fullstack.litestar.dev/latest/usage/installation.html">Installation</a>
  &middot;
  <a href="https://docs.fullstack.litestar.dev/latest/usage/development.html">Development</a>
  &middot;
  <a href="https://docs.fullstack.litestar.dev/latest/usage/security.html">Security</a>
  &middot;
  <a href="https://docs.fullstack.litestar.dev/latest/usage/queues-and-mcp.html">Queues &amp; MCP</a>
  &middot;
  <a href="https://docs.fullstack.litestar.dev/latest/usage/deployment.html">Deployment</a>
</p>

</div>

---

Litestar Fullstack is a working app you can run, read and borrow from. It shows how the first-party Litestar libraries fit together in one project: accounts and teams, several ways to sign in, background jobs, live AsyncAPI streams, an MCP server, an admin operations console, and a React 19 front end that talks to the API through a generated camelCase TypeScript SDK.

## What's inside

| Area | Built with |
| :--- | :--- |
| Web server | [Litestar](https://docs.litestar.dev/) on [Granian](https://github.com/emmett-framework/granian); routes and jobs are discovered by `litestar-autowire` |
| Database | PostgreSQL with SQLAlchemy 2 and [Advanced Alchemy](https://docs.advanced-alchemy.litestar.dev/) |
| Sign-in & Security | `litestar-security`: camelCase wire contract, cookie sessions, TOTP MFA, discoverable passkeys, GitHub OAuth2 (via `httpx2`), and scoped personal API keys |
| Background jobs | `litestar-queues` on PostgreSQL with `ChannelsPlugin` + `litestar-asyncapi` 3.1.0 (Scalar UI) and live browser streams (`createQueueEventStream`) |
| MCP server | `litestar-mcp[queues]` at `/mcp`, authenticated with API keys and paired with an interactive setup console at `/settings/api-keys` |
| Front end | React 19, Vite 8 (Rolldown), TanStack Router & Query, Tailwind CSS v4, WCAG light/dark/system themes, and generated SDK/channels via `litestar-vite` |
| Workspace & Admin UI | `/home`, `/teams` (full CRUD/roles/reports), `/tags`, `/tasks`, `/profile`, `/settings/security`, `/settings/api-keys`, and `/admin` (health, users, roles, tags, teams, queues, audit) |
| Email | Compiled React Email templates rendered and dispatched via `litestar-email` (`TemplateRenderer` + `SecurityEmailDispatcher`) |
| Deployment | Docker, Kubernetes and Railway |

## Quick start

You need [uv](https://docs.astral.sh/uv/), [Bun](https://bun.sh/) and Docker. Python 3.11 or newer works; CI tests 3.12 through 3.15.

```bash
uv sync --all-groups
make install
cp .env.local.example .env
make start-infra
make build-emails
uv run app database upgrade
uv run app run
```

`make start-infra` starts PostgreSQL, a local mail catcher and object storage in Docker. The app is served at <http://localhost:8000>. Sign up there, or create an account from the terminal; the command asks for the details and whether to make the account an administrator:

```bash
uv run app users create-user
```

## Everyday commands

| Command | What it does |
| :--- | :--- |
| `make install` | Install Python (`uv sync --all-groups`) and JavaScript dependencies |
| `make lint` | Run Ruff, Mypy, Pyright, Slotscheck, Codespell, and workflow checks |
| `make test` | Run the test suite against a throwaway PostgreSQL (`pytest-databases`) |
| `make frontend-check` | Lint (`biome check`) and test (`vitest run`) the React app |
| `make types` | Export OpenAPI & AsyncAPI 3.1.0 schemas and regenerate the TypeScript SDK/channels |
| `make build-emails` | Compile the React Email templates |
| `make build-wheel` | Build a wheel with the front end and email templates bundled in |
| `make docs` | Build the Sphinx documentation |

## Background jobs

Jobs run inside the web process by default, so there is nothing extra to start. To run them separately, set `QUEUES_PLACEMENT=external` and start a worker:

```bash
uv run app queues run
```

## Docker

Run the whole stack (database, migrations, API and worker) with one command:

```bash
make start-all-docker
```

## Deployment

Ready-to-use setups live in [`tools/deploy`](tools/deploy): Docker images, Kubernetes templates and a Railway script. The [deployment guide](https://docs.fullstack.litestar.dev/latest/usage/deployment.html) walks through each.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.rst](CONTRIBUTING.rst) to get set up, and join us on [Discord](https://discord.gg/litestar) if you want to talk it through first.

## License

[MIT](LICENSE)
