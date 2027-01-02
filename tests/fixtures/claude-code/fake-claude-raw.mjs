/**
 * Stand-in for the claude CLI in the Blood tests. No MCP SDK: the bridge is
 * plain Streamable HTTP, so node:http is enough.
 *
 * `--version` prints FAKE_CLAUDE_VERSION or 2.1.259.
 * FAKE_CLAUDE_ARGS_OUT receives JSON describing the launch when set.
 * FAKE_CLAUDE_STDIN receives every stdin line when set.
 * FAKE_CLAUDE_PIDS receives one line per spawned process when set.
 * FAKE_CLAUDE_SCENARIO names a JSONL scenario replayed after the user prompt.
 * Directives:
 *   {"fake":"text","text":"..."}                     stream one text reply
 *   {"fake":"call","id":"...","name":"...","arguments":{...}}   call the MCP bridge
 *   {"fake":"start-call",...}                        start the call without waiting
 *   {"fake":"reply"}                                 stream every finished result
 *   {"fake":"tool-turn","id":"...","name":"...","arguments":{...}}  stream a tool call, call MCP, then stream the result
 *   {"fake":"hold"}                                  stay alive
 *   {"fake":"exit","code":1,"stderr":"..."}
 *   {"fake":"ignore-term"}
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import http from "node:http";

const VERSION = process.env.FAKE_CLAUDE_VERSION || "2.1.259";
if (process.argv.includes("--version")) {
	process.stdout.write(VERSION + "\n");
	process.exit(0);
}

function argValue(name) {
	const at = process.argv.indexOf(name);
	return at === -1 ? "" : process.argv[at + 1];
}

const mcpConfigFile = argValue("--mcp-config");
const mcpConfig = JSON.parse(readFileSync(mcpConfigFile, "utf8")).mcpServers.learnharness;
const systemPromptFile = argValue("--system-prompt-file");
if (process.env.FAKE_CLAUDE_ARGS_OUT) {
	const picked = {};
	for (const key of ["MCP_TOOL_TIMEOUT", "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "CLAUDE_CODE_DISABLE_CLAUDE_MDS", "FAKE_CLAUDE_VERSION"]) {
		picked[key] = process.env[key] ?? null;
	}
	writeFileSync(process.env.FAKE_CLAUDE_ARGS_OUT, JSON.stringify({
		argv: process.argv.slice(2),
		cwd: process.cwd(),
		env: picked,
		systemPrompt: systemPromptFile ? readFileSync(systemPromptFile, "utf8") : null,
		mcpUrl: mcpConfig.url,
	}));
}
if (process.env.FAKE_CLAUDE_PIDS) appendFileSync(process.env.FAKE_CLAUDE_PIDS, process.pid + "\n");

function writeLine(value) {
	return new Promise((resolve) => process.stdout.write(JSON.stringify(value) + "\n", resolve));
}
function streamEvent(event) {
	return writeLine({ type: "stream_event", event });
}

async function writeTextReply(text) {
	await streamEvent({ type: "message_start", message: { usage: {} } });
	await streamEvent({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
	await streamEvent({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
	await streamEvent({ type: "content_block_stop", index: 0 });
	await streamEvent({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: {} });
	await streamEvent({ type: "message_stop" });
}

function mcpCall(directive) {
	const body = JSON.stringify({
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: {
			name: directive.name,
			arguments: directive.arguments ?? {},
			_meta: { "claudecode/toolUseId": directive.id },
		},
	});
	return new Promise((resolve, reject) => {
		const url = new URL(mcpConfig.url);
		const req = http.request({
			hostname: url.hostname,
			port: url.port,
			path: url.pathname,
			method: "POST",
			headers: {
				...mcpConfig.headers,
				"content-type": "application/json",
				"content-length": Buffer.byteLength(body),
			},
		}, (res) => {
			let data = "";
			res.on("data", (chunk) => { data += chunk; });
			res.on("end", () => {
				try {
					const parsed = JSON.parse(data);
					const content = parsed.result?.content ?? [];
					resolve(content.map((block) => block.text ?? "").join(""));
				} catch {
					resolve("");
				}
			});
		});
		req.on("error", reject);
		req.end(body);
	});
}

async function streamToolUse(directive) {
	await streamEvent({ type: "message_start", message: { usage: {} } });
	await streamEvent({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: directive.id, name: directive.name, input: {} } });
	await streamEvent({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(directive.arguments ?? {}) } });
	await streamEvent({ type: "content_block_stop", index: 0 });
	await streamEvent({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: {} });
	await streamEvent({ type: "message_stop" });
}

let input = "";
let onUser = () => {};
const userReceived = new Promise((resolve) => { onUser = resolve; });
createInterface({ input: process.stdin }).on("line", (line) => {
	input += line + "\n";
	if (process.env.FAKE_CLAUDE_STDIN) writeFileSync(process.env.FAKE_CLAUDE_STDIN, input);
	const message = JSON.parse(line);
	if (message.type !== "control_request") {
		onUser();
		return;
	}
	if (message.request.subtype === "initialize") {
		if (process.env.FAKE_CLAUDE_INIT === "ignore") return;
		writeLine({ type: "control_response", response: {
			request_id: message.request_id,
			subtype: process.env.FAKE_CLAUDE_INIT === "error" ? "error" : "success",
			response: {},
			error: "unsupported initialize",
		} });
	} else if (message.request.subtype === "get_context_usage") {
		writeLine({ type: "control_response", response: {
			request_id: message.request_id,
			subtype: "success",
			response: { maxTokens: process.env.FAKE_CLAUDE_WINDOW ? JSON.parse(process.env.FAKE_CLAUDE_WINDOW) : null },
		} });
	}
});
await userReceived;

const results = [];
const pending = [];
const lines = readFileSync(process.env.FAKE_CLAUDE_SCENARIO, "utf8").split("\n").filter(Boolean);
for (const line of lines) {
	const directive = JSON.parse(line);
	if (directive.fake === "text") {
		await writeTextReply(directive.text ?? "");
		continue;
	}
	if (directive.fake === "raw") {
		await new Promise((resolve) => process.stdout.write(directive.line + "\n", resolve));
		continue;
	}
	if (directive.fake === "tool-use") {
		await streamToolUse(directive);
		continue;
	}
	if (directive.fake === "hold") {
		setInterval(() => {}, 60000);
		break;
	}
	if (directive.fake === "ignore-term") {
		process.on("SIGTERM", () => {});
		continue;
	}
	if (directive.fake === "exit") {
		if (directive.stderr) process.stderr.write(directive.stderr);
		process.exit(directive.code ?? 0);
	}
	if (directive.fake === "call") {
		results.push(await mcpCall(directive));
		continue;
	}
	if (directive.fake === "start-call") {
		pending.push(mcpCall(directive));
		continue;
	}
	if (directive.fake === "reply") {
		for (const text of await Promise.all(pending.splice(0))) results.push(text);
		await writeTextReply(results.join(" | "));
		continue;
	}
	if (directive.fake === "tool-turn") {
		await streamToolUse({ ...directive, name: directive.streamName ?? ("mcp__learnharness__" + directive.name) });
		const text = await mcpCall(directive);
		await writeTextReply(text);
		continue;
	}
	await writeLine(JSON.parse(line));
}
