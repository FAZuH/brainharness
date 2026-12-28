# Black-box contract suite

Talks to a running BrainHarness server over HTTP only. It imports no
`@brainharness/*` package and nothing from `packages/`, so it can run against
the old TypeScript server or a future replacement.

## Run

```sh
npm run test:contract
```

Without arguments the runner starts the old TypeScript server from source
(`tsx packages/server/src/index.ts`) on free loopback ports:

- one browser-only instance (`LH_DESKTOP_SERVER` unset), with
  `LH_ALLOWED_HOSTS=contract-allowed.example`;
- one desktop-mode instance (`LH_DESKTOP_SERVER=1`, 64-character
  `LH_DESKTOP_API_SECRET`).

Start any other server command with the same env and both instances:

```sh
node tests/contract/run.mjs --server-cmd "tsx packages/server/src/index.ts"
CONTRACT_SERVER_CMD="tsx packages/server/src/index.ts" npm run test:contract
```

The command runs with the isolated PATH below (only `node` and `tsx` shims);
use an absolute path for any other binary. All cases, including access-guard
and static-SPA, run this way.

Against an already-running server:

```sh
node tests/contract/run.mjs --base-url http://127.0.0.1:3001
# or CONTRACT_BASE_URL=http://127.0.0.1:3001 npm run test:contract
```

In external mode the read-only cases run against that server. Access-guard
and static-SPA cases run only if `CONTRACT_DESKTOP_BASE_URL`,
`CONTRACT_DESKTOP_SECRET`, and `CONTRACT_STATIC_FIXTURE=1` are already set in
the environment; the runner does not clear them.

## Isolation

Each instance gets its own temp root with isolated `HOME`, XDG dirs,
`TMPDIR`, `TZ=UTC`, an empty `0600` `LH_AUTH_FILE`, `LH_IGNORE_ENV_KEYS=1`,
`LH_STATIC_DIR` pointing at `tests/contract/fixtures/static`, and a fresh copy
of `tests/fixtures/golden-data` as `LH_DATA_DIR`. The real user data, keys,
and network are never used.

- `PATH` contains only a private bin dir with `node` and `tsx` symlinks, so
  `/usr/bin/agy` and `/usr/bin/claude` are not found. `USER` is unset,
  `HOME` and `npm_config_prefix` are isolated, so the server's home-based
  binary lookup dirs are empty.
- On Linux, spawned servers and tests run in a user network + mount namespace
  (`unshare -Urnm`) with only loopback up. The server cannot reach the
  external network. If `unshare`/`ip` or user namespaces are unavailable, the
  runner warns clearly and continues without network isolation.
- In that sandbox, any existing `agy`/`claude` in the server's hardcoded
  lookup dirs (`/usr/local/bin`, `/opt/homebrew/bin`,
  `/run/current-system/sw/bin`) is bind-masked with an empty file.
- Limits: macOS has no network namespace here, so the runner warns and the
  server can reach the external network; the hardcoded lookup dirs are not
  masked there. On Linux without user namespaces the same limits apply.

## Cases

- `read-only.test.mjs`: `GET /api/boot`, `/api/settings`, `/api/themes`,
  `/api/chats`, `/api/chats/:id` (teach, practice, `?view=stats`, 404),
  `/api/graph`, `/api/graph/costs`, `/api/graph/render-settings`,
  `/api/graph/sources`, `/api/jobs` (list, empty, validation),
  `/api/activity`, `/api/search`, `/api/models`, `/api/keys`,
  `/api/custom-provider`, `/api/subscriptions`, `/api/antigravity`,
  `/api/claude-code`, `/api/stt/custom-key`, `/api/stt/token`,
  `/api/settings/prompts`. Folded costs use float tolerance.
- `access-guard.test.mjs`: browser Host check (including `/openapi.json`),
  cross-site write refusal, same-origin/non-browser writes, desktop
  trusted-window header on every API method (`/api`, `/api/`, GET/POST/PUT/
  PATCH/DELETE/OPTIONS/HEAD), refusal before reading the body, unguarded
  non-API paths.
- `static-spa.test.mjs`: HTML boot injection, SPA fallback, immutable asset
  caching, non-asset `no-cache`, strong quoted ETag stable across requests
  and driving 304, 404/405, encoded traversal, API paths excluded from
  fallback. Exact ETag values are never asserted; `text/plain` content types
  are matched case-insensitively with any charset spelling.

The runner snapshots `tests/fixtures/golden-data` before and after the run and
fails if any byte changed. It also snapshots each instance's data copy after
startup and fails if a read-only run mutates it. SIGINT/SIGTERM kills the test
child and servers and removes the temp root.

## Not covered here

Mutating endpoints, SSE streams, fake AI/CLI/credential providers, and
browser/desktop UI flows belong to later PRs.
