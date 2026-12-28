# Black-box contract suite

Talks to a running BrainHarness server over HTTP only. It imports no
`@brainharness/*` package and nothing from `packages/`, so it can run against
the TypeScript server from a `main` checkout or the Blood server.

## Run

There is no default server on this branch. Point the runner at a server
command (or an already-running server):

```sh
npm run test:contract -- --server-cmd "tsx /path/to/main-checkout/packages/server/src/index.ts"
node tests/contract/run.mjs --server-cmd "tsx /path/to/main-checkout/packages/server/src/index.ts"
CONTRACT_SERVER_CMD="tsx /path/to/main-checkout/packages/server/src/index.ts" npm run test:contract
```

The TypeScript server lives in a `main` checkout. The runner starts the
command on free loopback ports with:

- one browser-only instance (`LH_DESKTOP_SERVER` unset), with
  `LH_ALLOWED_HOSTS=contract-allowed.example`;
- one desktop-mode instance (`LH_DESKTOP_SERVER=1`, 64-character
  `LH_DESKTOP_API_SECRET`).

The command runs with the isolated PATH below (only `node` and `tsx` shims),
so `tsx` works as written; use an absolute path for any other binary. All
cases, including access-guard and static-SPA, run this way. Without
`--server-cmd`/`CONTRACT_SERVER_CMD` or `--base-url`/`CONTRACT_BASE_URL`, the
runner exits with an error explaining how to point it at the server.

Against an already-running server:

```sh
node tests/contract/run.mjs --base-url http://127.0.0.1:3001
# or CONTRACT_BASE_URL=http://127.0.0.1:3001 npm run test:contract
```

In external mode the read-only, plugin-document, and access-guard cases run
against that server. Access-guard and static-SPA cases run only if
`CONTRACT_DESKTOP_BASE_URL`, `CONTRACT_DESKTOP_SECRET`, and
`CONTRACT_STATIC_FIXTURE=1` are already set in the environment; the runner
does not clear them. Mutating cases and dropped-route cases are skipped in
external mode because they need fresh golden-data copies.

Test files run with `--test-concurrency=4` by default; override with `CONTRACT_TEST_CONCURRENCY=<n>`.

## Server kind

`--server ts|blood` (or `CONTRACT_SERVER_KIND=ts|blood`, default `ts`)
declares the target server kind. `blood` enables the dropped-route cases in
`dropped-routes.test.mjs`; with `ts` they are skipped and counted as skipped.
Dropped-route cases also require spawned mode (fresh golden-data copies).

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

- `openapi.test.mjs`: `GET /openapi.json` matches the frozen normalized
  snapshot `openapi.json` (57 paths, 83 operations). On `blood`, the dropped
  plugin paths (`/api/plugins*`, `/api/plugin-catalog*`) and local STT paths
  (`/api/stt/local`, `/api/stt/local/model`) may be absent; any path still
  present must match the snapshot, and no path may be added. Parakeet is not
  in the document (the engine is a free string path parameter), so it needs
  no schema allowance.
- `golden-data.test.mjs`: markdown export headers/body for both golden chats,
  `GET /api/graph/status`, the remaining golden jobs (demo and research),
  empty side-chat list, and image snapshot 404s.
- `stored-formats.test.mjs`: synthetic on-disk fixtures under
  `fixtures/stored-formats/` overlaid on a golden-data copy: custom theme
  file and active `appearance.theme`, prompt override files and
  `agent.prompts` switch, `graph/format.json` v1,
  `graph/source-organization.json` folders/placements, chat `version: 2`
  with `imageSnapshots`, `sideChats`, and `extractions`, and a job with
  `input`/`delivery`. Reads them back through the API and asserts the data
  copy is unchanged.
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
- `writes-chats.test.mjs`: chat create/rename/delete (`preserve`/`purge`),
  per-chat settings, artifact-ui invert persistence, dismiss on a seeded
  dangling question, steer validation and no-live-turn 409.
- `writes-themes-settings.test.mjs`: custom theme create/delete, settings
  section writes and validation, prompt override PUT/DELETE.
- `writes-graph.test.mjs`: positions, render settings, source organization
  actions, folder deletion scope, node deletion, source deletion.
- `writes-providers.test.mjs`: key set/delete, custom STT key, subscription
  controls and browser route, custom-provider ETag/If-Match and validation
  in browser and desktop modes. ChatGPT login/cancel effects are confirmed
  with a later `GET /api/subscriptions` (`pending` then `error`); native
  cancel leaves state unchanged and disconnect advances the provider epoch.
- `errors.test.mjs`: 404 empty bodies, malformed JSON 400s, and the
  400/404/405/409/413/415/503 matrix.
- `multipart-import.test.mjs`: `POST /api/graph/import` no-key refusal,
  missing files, malformed multipart, unsupported type, binary text.
- `plugin-documents.test.mjs`: OPTIONS 204 + `Allow`, 405 on other methods,
  unknown-plugin POST JSON error, browser cross-site 403, desktop header 403.
- `dropped-routes.test.mjs` (Blood only): dropped plugin/local-STT reads and
  actions, parakeet transcription refusal, parakeet settings refusal, saved
  parakeet engine treated as unset.
- `streams-events.test.mjs`: `GET /api/events` SSE headers, `chats-changed`
  frames in order, no `[DONE]` sentinel, cancel isolation across two
  connections, and `turn-started`/`turn-settled` payloads with the chat id.
- `streams-chat.test.mjs`: `GET /api/chats/:id/stream` unknown-chat 404,
  idle `turn-settled` + `[DONE]`, a fake-provider turn's frame order and
  persisted reply, reattach replay while running, `POST /api/activity/abort`
  (provider abort, partial persistence, clean stream close, 409 when idle),
  and `POST /api/chat` validation/409 contention without a second provider
  call.
- `streams-side-chat.test.mjs`: side-chat NDJSON headers and frame order
  (`thread`, `text`, `done`), persisted thread, watch replay, open/close
  PATCH, stop of a running answer (partial saved with `stopped: true`),
  refusals, and no provider call on refusals.
- `scenario-chat-sse-convergence.test.mjs`: seeded random create/rename/delete
  with overlapping `GET /api/chats` refreshes while listening to
  `/api/events`; every mutation emits one `chats-changed`, snapshots are never
  torn, and the final list matches the model. Prints its seed; set
  `CONTRACT_SEED` to replay.
- `scenario-turn-contention.test.mjs`: concurrent double `POST /api/chat`
  (one 200, one 409, one provider call), concurrent start/stream/abort, and a
  seeded random contention sequence; legal statuses, every stream ends with
  `[DONE]`, no dangling `turnInFlight`, and messages match accepted turns.
  Prints its seed; set `CONTRACT_SEED` to replay.
- `chats-export.test.mjs`: `GET /api/chats/:id/markdown` (404, golden teach
  content/disposition/created line/no `msg_` anchors, unicode and punctuation
  slugs) and `GET /api/chats/:id/images/:snapshotId` (bad/unknown ids, a
  practice chat `show_image` snapshot fetch with headers/body/sha256/PNG
  magic, cross-chat 404, `imageSnapshots` stripped from the chat record).
- `llm-stt.test.mjs`: `POST /api/stt/transcribe/custom` success with WAV
  multipart assertions and `multi` language omission; upstream 500/invalid
  JSON/invalid text/unreachable → 502 messages; refusals (415 wrong type, 400
  missing header/wrong engine/empty/odd PCM, 404 bogus/deepgram engine, 409
  stale settings, 503 unconfigured, no upstream calls on refusals).
- `cli-providers.test.mjs`: enabled Antigravity and Claude Code with fake
  `agy`/`claude` binaries and synthetic credential files: discovery, cached
  vs forced refresh, catalog rows, credential dirs unchanged, outdated/
  unparseable/discovery-failed/missing states, candidate selection, and
  desktop env stripping for CLI probes.
- `llm-extraction.test.mjs`: `POST /api/graph/coverage/extract` validation and
  unready-stage refusals, extractor → auditor merge with anchored findings,
  concurrent-run 409 and abort leaving coverage uncovered; `POST
  /api/graph/import` notes pipeline and source record; `GET /api/jobs`
  validation and `POST /api/activity/abort` job/extraction/plugin-worker
  kinds, including a live plugin worker task (plugin-worker cases skipped on
  Blood: plugin support is dropped).
- `stale-412.test.mjs`: `POST /api/chat` 412 when the selected model changes
  during the compaction gate, and `POST /api/chats/:id/steer` 412 when the
  live session binding is lost mid-turn (skipped on Blood: plugin session
  kinds are dropped).

Replay one scenario's printed seed with
`CONTRACT_SEED=<seed> npm run test:contract -- --server-cmd "..."` (or
`CONTRACT_SEED=<seed> node tests/contract/run.mjs --server-cmd "..."`).

`lib/fake-ai.mjs` is a loopback OpenAI-compatible fake provider (models,
streaming/non-streaming chat completions, scripted tool calls, gated
responses, request log) wired through `GET/POST /api/custom-provider` and
`PUT /api/settings/models`. `lib/fake-stt.mjs` is a loopback custom STT
server. `lib/streams.mjs` reads SSE/NDJSON frames with bounded waits and no
fixed sleeps. `tests/contract/fixtures/worker-plugin` is a backend-only
community plugin fixture that registers a worker and starts it through
`POST /api/plugins/:id/call`.

## Fresh copies for mutating cases

Mutating cases spawn their own server per case on a fresh copy of
`tests/fixtures/golden-data` under the run's temp root, using the runner's
resolved `--server-cmd`. The original fixture directory is never written.
Test-spawned servers are non-detached so the runner's process-group kill
cleans them up on SIGINT/SIGTERM.

Refusal and validation write cases re-read the affected resource (or the
case's data copy) afterwards and assert it is unchanged, so a server that
writes and then returns an error fails.

The runner snapshots `tests/fixtures/golden-data` before and after the run and
fails if any byte changed. It also snapshots each shared instance's data copy
after startup and fails if a read-only run mutates it. SIGINT/SIGTERM kills
the test child and servers and removes the temp root.

## Limits

- 499 is only returned to an aborted client and is not asserted.
- On the TS server, a custom-provider body over 64 KiB returns 499 with an
  empty body instead of 413 (suspected server bug); 413 is covered through
  `POST /api/subscriptions`.
- On the TS server, `POST /api/stt/transcribe/custom` with PCM over
  `DICTATION_MAX_PCM_BYTES` returns 499 with an empty body instead of 413
  "Recording exceeds the ten-minute limit." (suspected server bug); the case
  asserts the refusal paths below the limit and does not assert 413.
- On the TS server, `GET /api/jobs` without `chatId` returns 400 with an
  empty body (Effect query validation before the handler); the case asserts
  status 400 and an empty body.
- On the TS server, `DELETE /api/chats/:id` with a missing or bad `mode`
  returns 400 with an empty body (Effect query validation before the
  handler); the case asserts status 400 and that the chat still exists.
- On the TS server, `POST /api/chats` with malformed JSON falls back to `{}`
  and returns 200; this is not asserted.
- Exact ETag values are never asserted; only presence, quoting, and change
  across mutations.
- The `/api/events` `: ping` heartbeat (25s) is not asserted; it would make
  every run wait 25s. Stream lifetime is covered by triggering later events
  and by cancel isolation.
- Stream assertions check content-type, frame types/order, terminal marker,
  and persisted effects; they never assert exact chunk boundaries or timing.

## Not covered here

Old `scripts/e2e-client-server.mjs` and `tests/tear/*` scenarios not ported:
browser rendering, Vite proxy, and theme-boot checks (browser-only or already
covered by `static-spa.test.mjs`); `/api/plugins` (dropped feature, covered by
`dropped-routes.test.mjs`); the client-side stale-response bug in
`chat-sse-convergence` (client code, not server HTTP); and the tear
turn-server's simulated 15 ms handle (replaced by the fake provider).

- Browser/desktop UI flows.
- `POST /api/models` catalog refresh (contacts pi.dev; the offline 502 is not
  asserted).
- Real provider network calls, real sign-ins, and real CLI binaries.
- Multi-batch extraction and notes-import chunking: cases force one batch via
  `extractionChunkTokens: 10000`, so `GET /api/graph/status` chunk-job titles
  (` · i/n`) are not exercised.
- `POST /api/activity/abort` `turn` kind is covered in `streams-chat.test.mjs`.
