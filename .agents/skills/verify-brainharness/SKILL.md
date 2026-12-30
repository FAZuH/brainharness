---
name: verify-brainharness
description: Drive the real BrainHarness web screen against a running Blood (or old TypeScript) server with a fake model provider, and capture evidence. Use to prove a user-facing change works, or to run or extend the e2e tests.
---

# Verify BrainHarness

CLI: `C=.agents/skills/verify-brainharness/scripts/control-brainharness` (`$C help` lists commands and drive steps). Linux only. Run from the repo root.

Once per checkout: `npm ci`, then `npx playwright install chromium`. If `/tmp` is too small for Blood builds, set `TMPDIR` to a directory on disk.

## Launch

```sh
$C launch                      # builds screen + Blood binary, empty data dir
$C launch --seed golden        # copy of tests/fixtures/golden-data
BH_OLD_SERVER_DIR=<main checkout with node_modules> $C launch --server ts
```

Ready when it prints `ready: <url>`. Each run has its own temp dir, ports, HOME and fake provider, so runs can be side by side. `--no-build` skips the builds (stale code is then possible). Commands act on the last launched run unless `--run <dir>` or `BH_RUN` is set.

## Doctor

`$C doctor` (read-only). All lines must be `ok` before trusting a drive.

## Drive

```sh
$C drive --label theme --click 'role=button[name="Settings"]' \
  --click 'role=button[name="Appearance"]' --click 'role=button[name="Catppuccin Latte light"]' --shot latte
$C api GET /api/settings        # check the side effect
```

Each `drive` opens a fresh browser at `/`; server data persists between calls. `$C connect-fake` sets up the provider through the API when setup is not what you are testing. Journeys per feature: [features/](features/README.md).

## Evidence

`test-results/verify/<run>/`: screenshots, final ARIA snapshot, a log of steps and `/api` statuses, and `server.log` (copied at cleanup). Proof needs the action and the resulting state (reload, or `api`), driven through the screen, not only the API.

## Cleanup

`$C cleanup` stops only this run's processes and removes its temp data. Evidence stays. Never kill by process name.

## E2E tests

```sh
npm run test:e2e                                          # Blood server
BH_SERVER=ts BH_OLD_SERVER_DIR=<main checkout> npm run test:e2e
```

Specs are in `tests/e2e/`, launch through the same `scripts/lib.mjs`, and are not in CI. The last line gives pass / expected-fail / fail counts. A Blood-only gap is marked `test.fail(BLOOD, reason)` right before the blocked step, so earlier breakage still fails, and is listed under the feature's Gotchas. When it starts passing, Playwright reports a failure: remove the mark.
