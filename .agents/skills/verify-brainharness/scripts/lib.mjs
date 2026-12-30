import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { freePort, isolatedEnv } from "../../../../tests/contract/lib/env.mjs";
import { configureFakeProvider } from "../../../../tests/contract/lib/fake-ai.mjs";

export const ROOT = path.resolve(import.meta.dirname, "..", "..", "..", "..");
export const EVIDENCE_ROOT = path.join(ROOT, "test-results", "verify");
export const CURRENT = path.join(EVIDENCE_ROOT, "current-run");
const BLOOD_BIN = path.join(ROOT, "dist", "server", "brainharness-server");
const STATIC_DIR = path.join(ROOT, "packages", "app", "dist");
const FAKE = path.join(import.meta.dirname, "fake-provider.mjs");
const RUN_PREFIX = "bh-verify-";

export function serverKind(value = process.env.BH_SERVER) {
	const kind = value || "blood";
	if (kind !== "blood" && kind !== "ts") throw new Error(`server must be "blood" or "ts", got "${kind}"`);
	return kind;
}

function oldServerDir() {
	const dir = process.env.BH_OLD_SERVER_DIR;
	if (!dir) throw new Error("BH_OLD_SERVER_DIR is not set: point it at a `main` checkout with its dependencies installed");
	const resolved = path.resolve(dir);
	for (const file of ["packages/server/src/index.ts", "node_modules"]) {
		if (!fs.existsSync(path.join(resolved, file))) throw new Error(`BH_OLD_SERVER_DIR has no ${file}: ${resolved}`);
	}
	return resolved;
}

function run(command, args) {
	const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
	if (result.status !== 0) {
		throw new Error(`${command} ${args.join(" ")} failed\n${result.error?.message ?? ""}\n${result.stdout ?? ""}${result.stderr ?? ""}`.slice(-4000));
	}
}

/** Build the screen and, for the Blood server, its binary. */
export function build(kind) {
	if (kind === "ts") oldServerDir();
	run("npm", ["run", "build:app"]);
	if (kind === "blood") run("blood", ["build", "packages/server", "-o", BLOOD_BIN]);
}

function startTime(pid) {
	try {
		const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
		const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
		return fields[0] === "Z" ? null : fields[19];
	} catch {
		return null;
	}
}

export function alive(proc) {
	return proc.startTime !== null && startTime(proc.pid) === proc.startTime;
}

function start(command, args, { cwd, env, logPath }) {
	const log = fs.openSync(logPath, "a");
	const child = spawn(command, args, { cwd, env, detached: true, stdio: ["ignore", log, log] });
	fs.closeSync(log);
	child.on("error", () => {});
	child.unref();
	return { pid: child.pid, startTime: startTime(child.pid) };
}

async function waitFor(what, proc, logPath, probe, timeoutMs = 30_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (!alive(proc)) break;
		const value = await probe().catch(() => null);
		if (value) return value;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8").slice(-3000) : "";
	throw new Error(`${what} did not become ready (${alive(proc) ? "timeout" : "exited"})\n${log}`);
}

/** Start the fake provider and one server on own ports, with an empty data
 * dir or a copy of the golden fixtures. */
export async function launch({ server, seed } = {}) {
	if (seed && seed !== "golden") throw new Error(`unknown seed "${seed}" (only "golden")`);
	const kind = serverKind(server);
	const serverRoot = kind === "ts" ? oldServerDir() : ROOT;
	if (!fs.existsSync(path.join(STATIC_DIR, "index.html"))) throw new Error("screen is not built: run `control-brainharness build`");
	if (kind === "blood" && !fs.existsSync(BLOOD_BIN)) throw new Error("Blood server is not built: run `control-brainharness build`");

	const runDir = fs.mkdtempSync(path.join(os.tmpdir(), RUN_PREFIX));
	const instance = {
		home: path.join(runDir, "home"),
		dataDir: path.join(runDir, "data"),
		authFile: path.join(runDir, "auth.json"),
		tmpDir: path.join(runDir, "tmp"),
		binDir: path.join(runDir, "bin"),
	};
	for (const dir of [instance.home, instance.dataDir, instance.tmpDir, instance.binDir]) fs.mkdirSync(dir, { recursive: true });
	fs.symlinkSync(process.execPath, path.join(instance.binDir, "node"));
	if (seed) fs.cpSync(path.join(ROOT, "tests", "fixtures", "golden-data"), instance.dataDir, { recursive: true });
	fs.writeFileSync(instance.authFile, "{}\n", { mode: 0o600 });

	const state = { runDir, server: kind, dataDir: instance.dataDir, processes: {} };
	const save = () => fs.writeFileSync(path.join(runDir, "state.json"), `${JSON.stringify(state, null, 2)}\n`);
	try {
		const fakeLog = path.join(runDir, "fake-provider.log");
		const portFile = path.join(runDir, "fake-port");
		const fake = start(process.execPath, [FAKE, portFile], { cwd: ROOT, env: { PATH: instance.binDir }, logPath: fakeLog });
		state.processes.fake = fake;
		save();
		state.fakeUrl = await waitFor("fake provider", fake, fakeLog, async () => fs.readFileSync(portFile, "utf8"));

		const port = await freePort();
		state.port = port;
		state.url = `http://127.0.0.1:${port}`;
		state.log = path.join(runDir, "server.log");
		const env = isolatedEnv(instance, {
			PORT: String(port),
			HOSTNAME: "127.0.0.1",
			LH_SERVER_ROOT: serverRoot,
			LH_STATIC_DIR: STATIC_DIR,
		});
		const [command, args] =
			kind === "blood"
				? [BLOOD_BIN, []]
				: [process.execPath, [path.join(serverRoot, "node_modules", "tsx", "dist", "cli.mjs"), path.join(serverRoot, "packages", "server", "src", "index.ts")]];
		const proc = start(command, args, { cwd: serverRoot, env, logPath: state.log });
		state.processes.server = proc;
		save();
		await waitFor("server", proc, state.log, async () => (await fetch(`${state.url}/api/boot`)).ok);
		return state;
	} catch (error) {
		await stop(runDir);
		throw error;
	}
}

export function load(runDir) {
	const dir = runDir || process.env.BH_RUN || (fs.existsSync(CURRENT) ? fs.readFileSync(CURRENT, "utf8").trim() : "");
	if (!dir) throw new Error("no run: launch first, or pass --run <dir>");
	const file = path.join(dir, "state.json");
	if (!fs.existsSync(file)) throw new Error(`no run at ${dir}`);
	return JSON.parse(fs.readFileSync(file, "utf8"));
}

function signal(proc, name) {
	try {
		process.kill(-proc.pid, name);
	} catch {
		/* already gone */
	}
}

/** Stop only the processes this run started, then remove its temp dir. */
export async function stop(runDir) {
	if (!path.basename(runDir).startsWith(RUN_PREFIX)) throw new Error(`not a verification run dir: ${runDir}`);
	const file = path.join(runDir, "state.json");
	const processes = fs.existsSync(file) ? Object.values(JSON.parse(fs.readFileSync(file, "utf8")).processes) : [];
	const live = processes.filter(alive);
	for (const proc of live) signal(proc, "SIGTERM");
	const deadline = Date.now() + 3000;
	while (Date.now() < deadline && live.some(alive)) await new Promise((resolve) => setTimeout(resolve, 50));
	for (const proc of live.filter(alive)) signal(proc, "SIGKILL");
	fs.rmSync(runDir, { recursive: true, force: true });
}

/** Point every model slot at the fake provider through the public API, for
 * journeys that are not about provider setup itself. */
export async function connectFake(state) {
	await configureFakeProvider(state.url, { baseUrl: state.fakeUrl });
}
