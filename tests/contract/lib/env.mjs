import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
export const GOLDEN_DATA = path.join(ROOT, "tests", "fixtures", "golden-data");
export const STATIC_FIXTURE = path.join(ROOT, "tests", "contract", "fixtures", "static");
export const TSX = path.join(ROOT, "node_modules", ".bin", "tsx");

export function snapshotDir(dir) {
	const files = {};
	const walk = (current, relative) => {
		const entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			const full = path.join(current, entry.name);
			const rel = relative ? `${relative}/${entry.name}` : entry.name;
			if (entry.isDirectory()) walk(full, rel);
			else if (entry.isFile()) files[rel] = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex");
			else if (entry.isSymbolicLink()) files[rel] = `symlink:${fs.readlinkSync(full)}`;
		}
	};
	walk(dir, "");
	return files;
}

export function diffSnapshots(before, after) {
	const changes = [];
	for (const [file, hash] of Object.entries(before)) {
		if (!(file in after)) changes.push(`removed ${file}`);
		else if (after[file] !== hash) changes.push(`changed ${file}`);
	}
	for (const file of Object.keys(after)) {
		if (!(file in before)) changes.push(`added ${file}`);
	}
	return changes;
}

export function freePort() {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
		server.on("error", reject);
	});
}

export function prepareInstance(root, name) {
	const instanceRoot = path.join(root, name);
	const home = path.join(instanceRoot, "home");
	const dataDir = path.join(instanceRoot, "data");
	const authFile = path.join(instanceRoot, "auth.json");
	const tmpDir = path.join(instanceRoot, "tmp");
	const binDir = path.join(instanceRoot, "bin");
	for (const dir of [home, path.join(home, ".config"), path.join(home, ".cache"), path.join(home, ".local", "share"), path.join(home, ".local", "state"), tmpDir, binDir]) {
		fs.mkdirSync(dir, { recursive: true });
	}
	fs.symlinkSync(process.execPath, path.join(binDir, "node"));
	fs.symlinkSync(TSX, path.join(binDir, "tsx"));
	fs.cpSync(GOLDEN_DATA, dataDir, { recursive: true });
	fs.writeFileSync(authFile, "{}\n", { mode: 0o600 });
	fs.chmodSync(authFile, 0o600);
	return { instanceRoot, home, dataDir, authFile, tmpDir, binDir };
}

export function isolatedEnv(instance, extra = {}) {
	const { home, dataDir, authFile, tmpDir, binDir } = instance;
	return {
		PATH: binDir,
		HOME: home,
		XDG_CONFIG_HOME: path.join(home, ".config"),
		XDG_CACHE_HOME: path.join(home, ".cache"),
		XDG_DATA_HOME: path.join(home, ".local", "share"),
		XDG_STATE_HOME: path.join(home, ".local", "state"),
		PI_CODING_AGENT_DIR: path.join(home, ".pi"),
		CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
		CODEX_HOME: path.join(home, ".codex"),
		npm_config_prefix: path.join(home, ".npm-global"),
		TMPDIR: tmpDir,
		TZ: "UTC",
		LANG: "C.UTF-8",
		NODE_ENV: "production",
		LH_DATA_DIR: dataDir,
		LH_AUTH_FILE: authFile,
		LH_IGNORE_ENV_KEYS: "1",
		...extra,
	};
}

export function findExecutable(name) {
	const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
	for (const dir of dirs) {
		const candidate = path.join(dir, name);
		try {
			fs.accessSync(candidate, fs.constants.X_OK);
			if (fs.statSync(candidate).isFile()) return candidate;
		} catch {
			/* keep searching */
		}
	}
	return null;
}

function probe(url) {
	return new Promise((resolve) => {
		const req = http.get(url, (res) => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
		req.on("error", () => resolve(0));
		req.setTimeout(1000, () => {
			req.destroy();
			resolve(0);
		});
	});
}

export async function startServer({ name, instance, extraEnv = {}, logDir, command, onSpawn, detached = true }) {
	if (!command) throw new Error("startServer requires a server command");
	const port = await freePort();
	const url = `http://127.0.0.1:${port}`;
	const env = isolatedEnv(instance, { PORT: String(port), HOSTNAME: "127.0.0.1", ...extraEnv });
	const logPath = path.join(logDir, `${name}.log`);
	const logStream = fs.createWriteStream(logPath);
	const child = spawn(command, {
		cwd: ROOT,
		env,
		detached,
		shell: true,
		stdio: ["ignore", "pipe", "pipe"],
	});
	let logTail = "";
	const keep = (chunk) => {
		logStream.write(chunk);
		logTail = (logTail + chunk.toString("utf8")).slice(-4000);
	};
	child.stdout.on("data", keep);
	child.stderr.on("data", keep);
	let exited = false;
	let exitCode;
	child.on("exit", (code) => {
		exited = true;
		exitCode = code;
	});
	child.on("error", (error) => {
		exited = true;
		exitCode = exitCode ?? 1;
		logTail = `${logTail}\n${error.message}`.slice(-4000);
	});

	const handle = {
		name,
		url,
		port,
		child,
		logPath,
		async stop() {
			await stopProcess(child, detached);
			logStream.end();
		},
	};
	onSpawn?.(handle);

	const deadline = Date.now() + 30_000;
	let ready = false;
	while (Date.now() < deadline) {
		if (exited) {
			logStream.end();
			throw new Error(`${name} server exited early (code ${exitCode})\n${logTail}`);
		}
		const status = await probe(`${url}/api/boot`);
		if (status > 0) {
			ready = true;
			break;
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	if (!ready) {
		await stopProcess(child, detached);
		logStream.end();
		throw new Error(`${name} server did not become ready within 30s\n${logTail}`);
	}

	return handle;
}

let caseCounter = 0;

/** Start a server on a fresh copy of the golden data for one mutating case.
 * The server is non-detached so the runner's process-group kill reaches it. */
export async function startCaseServer(name, { desktop = false, extraEnv = {}, mutate } = {}) {
	const root = process.env.CONTRACT_TMP_ROOT;
	if (!root) throw new Error("CONTRACT_TMP_ROOT is not set; run via tests/contract/run.mjs");
	const casesRoot = path.join(root, "cases");
	const logDir = path.join(casesRoot, "logs");
	fs.mkdirSync(logDir, { recursive: true });
	const id = `${name.replace(/[^A-Za-z0-9_-]+/g, "-")}-${process.pid}-${++caseCounter}`;
	const instance = prepareInstance(casesRoot, id);
	mutate?.(instance);
	const secret = "a".repeat(64);
	const handle = await startServer({
		name: id,
		instance,
		extraEnv: {
			...(desktop ? { LH_DESKTOP_SERVER: "1", LH_DESKTOP_API_SECRET: secret } : {}),
			...extraEnv,
		},
		logDir,
		command: process.env.CONTRACT_SERVER_CMD || undefined,
		detached: false,
	});
	return { ...handle, instance, desktopSecret: desktop ? secret : undefined };
}

export async function withCaseServer(name, options, fn) {
	const server = await startCaseServer(name, options);
	try {
		return await fn(server);
	} finally {
		await server.stop();
		fs.rmSync(server.instance.instanceRoot, { recursive: true, force: true });
	}
}

function stopProcess(child, detached = true) {
	if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
	return new Promise((resolve) => {
		let timer;
		const done = () => {
			if (timer) clearTimeout(timer);
			resolve();
		};
		child.once("exit", done);
		const kill = (signal) => {
			if (detached) {
				try {
					process.kill(-child.pid, signal);
					return true;
				} catch {
					/* fall back to the direct child */
				}
			}
			try {
				child.kill(signal);
				return true;
			} catch {
				return false;
			}
		};
		if (!kill("SIGTERM")) {
			done();
			return;
		}
		timer = setTimeout(() => {
			kill("SIGKILL");
			resolve();
		}, 3000);
		timer.unref();
	});
}
