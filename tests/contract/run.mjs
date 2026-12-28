#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	GOLDEN_DATA,
	STATIC_FIXTURE,
	diffSnapshots,
	findExecutable,
	prepareInstance,
	snapshotDir,
	startServer,
} from "./lib/env.mjs";

const CONTRACT_DIR = import.meta.dirname;

function usage() {
	console.log(`Usage: node tests/contract/run.mjs [--base-url <url> | --server-cmd "<cmd>"] [--server ts|blood]

There is no default server on this branch. Pass --server-cmd (or
CONTRACT_SERVER_CMD) to start a server command on free loopback ports with
isolated HOME/XDG/PATH, copies of tests/fixtures/golden-data, empty auth files,
LH_IGNORE_ENV_KEYS=1 and TZ=UTC: one browser-only instance and one desktop-mode
instance. The TypeScript server lives in a main checkout, for example:

  node tests/contract/run.mjs --server-cmd "tsx /path/to/main-checkout/packages/server/src/index.ts"

The command runs with an isolated PATH containing only node and tsx shims; use
an absolute path for other binaries.

--server / CONTRACT_SERVER_KIND declares the target server kind. "blood" enables
the dropped-route cases (skipped by default and counted as skipped); "ts" is the
default.

--base-url / CONTRACT_BASE_URL runs against an already-running server. Access-guard
and static-SPA tests run only when CONTRACT_DESKTOP_BASE_URL / CONTRACT_STATIC_FIXTURE
are set in the environment. Mutating cases and dropped-route cases are skipped in
external mode because they need fresh golden-data copies.

On Linux, spawned servers run in a user network namespace with loopback only.`);
}

function fail(message) {
	console.error(`[contract] ${message}`);
	usage();
	process.exit(2);
}

function parseArgs(argv) {
	let baseUrl = (process.env.CONTRACT_BASE_URL ?? "").trim();
	let serverCmd = (process.env.CONTRACT_SERVER_CMD ?? "").trim();
	let serverKind = (process.env.CONTRACT_SERVER_KIND ?? "ts").trim().toLowerCase();
	const concurrencyRaw = (process.env.CONTRACT_TEST_CONCURRENCY ?? "4").trim();
	const concurrency = Number(concurrencyRaw);
	if (!Number.isInteger(concurrency) || concurrency < 1) fail(`CONTRACT_TEST_CONCURRENCY must be a positive integer, got "${concurrencyRaw}"`);
	let baseUrlFlag = false;
	let serverCmdFlag = false;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--base-url") {
			const value = argv[++i];
			if (!value || value.startsWith("--") || !value.trim()) fail("--base-url requires a value");
			baseUrl = value.trim();
			baseUrlFlag = true;
		} else if (arg.startsWith("--base-url=")) {
			const value = arg.slice("--base-url=".length).trim();
			if (!value) fail("--base-url requires a value");
			baseUrl = value;
			baseUrlFlag = true;
		} else if (arg === "--server-cmd") {
			const value = argv[++i];
			if (!value || value.startsWith("--") || !value.trim()) fail("--server-cmd requires a value");
			serverCmd = value.trim();
			serverCmdFlag = true;
		} else if (arg.startsWith("--server-cmd=")) {
			const value = arg.slice("--server-cmd=".length).trim();
			if (!value) fail("--server-cmd requires a value");
			serverCmd = value;
			serverCmdFlag = true;
		} else if (arg === "--server") {
			const value = argv[++i];
			if (!value || value.startsWith("--") || !value.trim()) fail("--server requires a value");
			serverKind = value.trim().toLowerCase();
		} else if (arg.startsWith("--server=")) {
			const value = arg.slice("--server=".length).trim().toLowerCase();
			if (!value) fail("--server requires a value");
			serverKind = value;
		} else if (arg === "--help" || arg === "-h") {
			usage();
			process.exit(0);
		} else {
			fail(`Unknown argument: ${arg}`);
		}
	}

	if (serverKind !== "ts" && serverKind !== "blood") fail(`--server must be "ts" or "blood", got "${serverKind}"`);
	if (baseUrlFlag && serverCmdFlag) fail("choose either --base-url or --server-cmd, not both");
	if (baseUrlFlag) serverCmd = "";
	if (serverCmdFlag) baseUrl = "";
	if (baseUrl && serverCmd) fail("choose either CONTRACT_BASE_URL or CONTRACT_SERVER_CMD, not both");
	if (!baseUrl && !serverCmd) {
		fail(
			'no server target: this branch has no default server. Pass --server-cmd "tsx /path/to/main-checkout/packages/server/src/index.ts" (or CONTRACT_SERVER_CMD) to run the TypeScript server from a main checkout, or --base-url <url> (or CONTRACT_BASE_URL) for an already-running server.',
		);
	}

	return { baseUrl: baseUrl.replace(/\/+$/, ""), serverCmd, serverKind, concurrency };
}

async function maybeReexecInSandbox(args) {
	if (args.baseUrl) return;
	if (process.env.CONTRACT_SANDBOX === "1") return;
	if (process.platform !== "linux") {
		console.warn(
			"[contract] warning: network isolation is only implemented on Linux; the spawned server can reach the external network",
		);
		return;
	}
	const unshare = findExecutable("unshare");
	const ip = findExecutable("ip");
	if (!unshare || !ip) {
		console.warn(
			"[contract] warning: unshare/ip not found; the spawned server can reach the external network",
		);
		return;
	}
	const probe = spawnSync(unshare, ["-Urnm", process.execPath, "-e", ""], { stdio: "ignore" });
	if (probe.status !== 0) {
		console.warn(
			"[contract] warning: user namespaces are unavailable; the spawned server can reach the external network",
		);
		return;
	}
	const sh = findExecutable("sh") ?? "/bin/sh";
	const mount = findExecutable("mount");
	const emptyFile = path.join(os.tmpdir(), `bh-contract-empty-${process.pid}`);
	fs.writeFileSync(emptyFile, "", { mode: 0o000 });
	fs.chmodSync(emptyFile, 0o000);
	const script = `
set -e
"$CONTRACT_IP" link set lo up
if [ -n "$CONTRACT_MOUNT" ]; then
  for d in /usr/local/bin /opt/homebrew/bin /run/current-system/sw/bin; do
    for n in agy claude; do
      if [ -e "$d/$n" ] || [ -L "$d/$n" ]; then
        if ! "$CONTRACT_MOUNT" --bind "$CONTRACT_EMPTY_FILE" "$d/$n" 2>/dev/null; then
          echo "[contract] warning: could not mask $d/$n" >&2
        fi
      fi
    done
  done
fi
exec "$0" "$@"
`;
	const child = spawn(
		unshare,
		["-Urnm", "--", sh, "-c", script, process.execPath, ...process.argv.slice(1)],
		{
			stdio: "inherit",
			env: {
				...process.env,
				CONTRACT_SANDBOX: "1",
				CONTRACT_EMPTY_FILE: emptyFile,
				CONTRACT_IP: ip,
				CONTRACT_MOUNT: mount ?? "",
			},
		},
	);
	const forward = (signal) => {
		try {
			child.kill(signal);
		} catch {
			/* child already gone */
		}
	};
	process.on("SIGINT", () => forward("SIGINT"));
	process.on("SIGTERM", () => forward("SIGTERM"));
	const code = await new Promise((resolve) => {
		child.on("error", (error) => {
			console.error(`[contract] sandbox launch failed: ${error.message}`);
			resolve(1);
		});
		child.on("exit", (exitCode, signal) => resolve(exitCode ?? (signal ? 1 : 0)));
	});
	fs.rmSync(emptyFile, { force: true });
	process.exit(code);
}

function runTests(testFiles, env, concurrency) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ["--test", `--test-concurrency=${concurrency}`, ...testFiles], {
			cwd: path.resolve(CONTRACT_DIR, "..", ".."),
			env,
			detached: true,
			stdio: "inherit",
		});
		testChild = child;
		child.on("error", (error) => {
			testChild = null;
			reject(error);
		});
		child.on("exit", (code, signal) => {
			testChild = null;
			resolve(code ?? (signal ? 1 : 0));
		});
	});
}

const args = parseArgs(process.argv.slice(2));
await maybeReexecInSandbox(args);

const fixtureBefore = snapshotDir(GOLDEN_DATA);
const servers = [];
let testChild = null;
let root;
let exitCode = 0;
let shuttingDown = false;

async function cleanup(removeRoot) {
	if (testChild) await stopProcess(testChild);
	for (const server of servers) await server.stop();
	if (removeRoot && root && !process.env.CONTRACT_KEEP_TMP) {
		fs.rmSync(root, { recursive: true, force: true });
	}
}

async function handleSignal(code) {
	if (shuttingDown) return;
	shuttingDown = true;
	try {
		await cleanup(true);
	} finally {
		process.exit(code);
	}
}

process.on("SIGINT", () => handleSignal(130));
process.on("SIGTERM", () => handleSignal(143));

try {
	const testFiles = fs
		.readdirSync(CONTRACT_DIR)
		.filter((name) => name.endsWith(".test.mjs"))
		.sort()
		.map((name) => path.join(CONTRACT_DIR, name));

	let testEnv;
	let dataSnapshots = [];

	if (args.baseUrl) {
		console.log(`[contract] target ${args.baseUrl} (external, server kind ${args.serverKind})`);
		testEnv = {
			...process.env,
			CONTRACT_BASE_URL: args.baseUrl,
			CONTRACT_SERVER_KIND: args.serverKind,
		};
	} else {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "bh-contract-"));
		const logDir = path.join(root, "logs");
		fs.mkdirSync(logDir, { recursive: true });
		const staticDir = path.join(root, "static");
		fs.cpSync(STATIC_FIXTURE, staticDir, { recursive: true });

		const browserInstance = prepareInstance(root, "browser");
		const desktopInstance = prepareInstance(root, "desktop");
		const command = args.serverCmd;

		const browser = await startServer({
			name: "browser",
			instance: browserInstance,
			extraEnv: { LH_STATIC_DIR: staticDir, LH_ALLOWED_HOSTS: "contract-allowed.example" },
			logDir,
			command,
			onSpawn: (handle) => servers.push(handle),
		});

		const secret = "a".repeat(64);
		const desktop = await startServer({
			name: "desktop",
			instance: desktopInstance,
			extraEnv: {
				LH_STATIC_DIR: staticDir,
				LH_DESKTOP_SERVER: "1",
				LH_DESKTOP_API_SECRET: secret,
			},
			logDir,
			command,
			onSpawn: (handle) => servers.push(handle),
		});

		dataSnapshots = [
			{ name: "browser", dir: browserInstance.dataDir, before: snapshotDir(browserInstance.dataDir) },
			{ name: "desktop", dir: desktopInstance.dataDir, before: snapshotDir(desktopInstance.dataDir) },
		];

		console.log(`[contract] browser ${browser.url} (log ${browser.logPath})`);
		console.log(`[contract] desktop ${desktop.url} (log ${desktop.logPath})`);
		console.log(`[contract] server kind ${args.serverKind}`);
		testEnv = {
			...process.env,
			CONTRACT_BASE_URL: browser.url,
			CONTRACT_DESKTOP_BASE_URL: desktop.url,
			CONTRACT_DESKTOP_SECRET: secret,
			CONTRACT_STATIC_FIXTURE: "1",
			CONTRACT_TMP_ROOT: root,
			CONTRACT_SPAWNED: "1",
			CONTRACT_SERVER_CMD: args.serverCmd,
			CONTRACT_SERVER_KIND: args.serverKind,
		};
	}

	const code = await runTests(testFiles, testEnv, args.concurrency);
	if (!shuttingDown) {
		if (code !== 0) exitCode = code;

		for (const snapshot of dataSnapshots) {
			const changes = diffSnapshots(snapshot.before, snapshotDir(snapshot.dir));
			if (changes.length > 0) {
				console.error(`[contract] ${snapshot.name} data copy changed during read-only run: ${changes.join(", ")}`);
				exitCode = 1;
			}
		}
	}
} catch (error) {
	if (!shuttingDown) {
		console.error(`[contract] ${error instanceof Error ? error.message : String(error)}`);
		exitCode = 1;
	}
} finally {
	await cleanup(false);
}

if (!shuttingDown) {
	const fixtureChanges = diffSnapshots(fixtureBefore, snapshotDir(GOLDEN_DATA));
	if (fixtureChanges.length > 0) {
		console.error(`[contract] golden fixture directory changed: ${fixtureChanges.join(", ")}`);
		exitCode = 1;
	} else {
		console.log("[contract] golden fixture directory unchanged");
	}

	if (root) {
		if (exitCode !== 0) {
			console.error(`[contract] temp root kept at ${root}`);
		} else if (!process.env.CONTRACT_KEEP_TMP) {
			fs.rmSync(root, { recursive: true, force: true });
		}
	}
}

// A signal handler owns cleanup and the exit code; wait for it instead of exiting 0.
if (shuttingDown) await new Promise(() => {});
process.exit(exitCode);

function stopProcess(child) {
	if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
	return new Promise((resolve) => {
		let timer;
		const done = () => {
			if (timer) clearTimeout(timer);
			resolve();
		};
		child.once("exit", done);
		try {
			process.kill(-child.pid, "SIGTERM");
		} catch {
			try {
				child.kill("SIGTERM");
			} catch {
				done();
				return;
			}
		}
		timer = setTimeout(() => {
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				try {
					child.kill("SIGKILL");
				} catch {
					/* already gone */
				}
			}
			resolve();
		}, 3000);
		timer.unref();
	});
}
