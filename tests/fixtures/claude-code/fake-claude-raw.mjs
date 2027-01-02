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
 *   {"fake":"tool-batch","calls":[{"id":"...","name":"...","arguments":{...}}]}  stream one message with several tool calls
 *   {"fake":"cancel-call","id":"..."}                send notifications/cancelled for a pending call
 *   {"fake":"checkpoint"}                            write FAKE_CLAUDE_CHECKPOINT when set
 *   {"fake":"probe-auth","authorization":"..."}      POST to the bridge with the given (or no) Authorization and record the status
 *   {"fake":"abandoned"}                             stream an abandoned attempt the CLI retries
 *   {"fake":"refusal","category":"...","explanation":"..."}  stream a refusal message with stop details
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
	for (const key of ["MCP_TOOL_TIMEOUT", "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "CLAUDE_CODE_DISABLE_CLAUDE_MDS", "FAKE_CLAUDE_VERSION", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) {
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

let nextRpcId = 1;

function mcpPost(payload, headers, onRequest) {
	const body = JSON.stringify(payload);
	return new Promise((resolve, reject) => {
		const url = new URL(mcpConfig.url);
		const req = http.request({
			hostname: url.hostname,
			port: url.port,
			path: url.pathname,
			method: "POST",
			headers: {
				...headers,
				"content-type": "application/json",
				"content-length": Buffer.byteLength(body),
			},
		}, (res) => {
			let data = "";
			res.on("data", (chunk) => { data += chunk; });
			res.on("end", () => {
				resolve({ status: res.statusCode, data });
			});
		});
		req.on("error", reject);
		req.end(body);
		if (onRequest) onRequest(req);
	});
}

function mcpCallStart(directive) {
	const rpcId = nextRpcId++;
	const promise = mcpPost({
		jsonrpc: "2.0",
		id: rpcId,
		method: "tools/call",
		params: {
			name: directive.name,
			arguments: directive.arguments ?? {},
			_meta: { "claudecode/toolUseId": directive.id },
		},
	}, mcpConfig.headers).then(({ data }) => {
		try {
			const parsed = JSON.parse(data);
			const content = parsed.result?.content ?? [];
			return content.map((block) => block.text ?? "").join("");
		} catch {
			return "";
		}
	});
	return { rpcId, promise };
}

function mcpCall(directive) {
	return mcpCallStart(directive).promise;
}

async function streamToolUse(directive) {
	await streamToolBatch([directive]);
}

async function streamToolBatch(calls) {
	await streamEvent({ type: "message_start", message: { usage: {} } });
	let index = 0;
	for (const call of calls) {
		const name = call.streamName ?? call.name;
		await streamEvent({ type: "content_block_start", index, content_block: { type: "tool_use", id: call.id, name, input: {} } });
		await streamEvent({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.arguments ?? {}) } });
		await streamEvent({ type: "content_block_stop", index });
		index++;
	}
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
const pendingIds = new Map();
const lines = readFileSync(process.env.FAKE_CLAUDE_SCENARIO, "utf8").split("\n").filter(Boolean);
for (const line of lines) {
	const directive = JSON.parse(line);
	if (directive.fake === "checkpoint") {
		if (process.env.FAKE_CLAUDE_CHECKPOINT) writeFileSync(process.env.FAKE_CLAUDE_CHECKPOINT, "1");
		continue;
	}
	if (directive.fake === "probe-auth") {
		const headers = { ...mcpConfig.headers };
		if (directive.authorization === undefined) delete headers.Authorization;
		else headers.Authorization = directive.authorization;
		const res = await mcpPost({ jsonrpc: "2.0", id: nextRpcId++, method: "tools/list", params: {} }, headers);
		if (process.env.FAKE_CLAUDE_AUTH_OUT) appendFileSync(process.env.FAKE_CLAUDE_AUTH_OUT, `${res.status}\n`);
		continue;
	}
	if (directive.fake === "abandoned") {
		await streamEvent({ type: "message_start", message: { usage: { output_tokens: 8 } } });
		let index = 0;
		if (directive.call) {
			await streamEvent({ type: "content_block_start", index, content_block: { type: "tool_use", id: directive.call.id, name: "mcp__learnharness__" + directive.call.name, input: {} } });
			await streamEvent({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(directive.call.arguments ?? {}) } });
			await streamEvent({ type: "content_block_stop", index });
			index++;
		}
		await streamEvent({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "" } });
		await streamEvent({ type: "content_block_stop", index });
		await writeLine({ type: "stream_event", event: { type: "message_stop" }, abandoned_blocks: { api_message_id: "msg_abandoned", from_block_index: 0 } });
		await writeLine({ type: "system", subtype: "api_retry", attempt: 1, error: "unknown" });
		continue;
	}
	if (directive.fake === "refusal") {
		await streamEvent({ type: "message_start", message: { usage: {} } });
		const delta = { stop_reason: "refusal" };
		const details = {};
		if (directive.category !== undefined) details.category = directive.category;
		if (directive.explanation !== undefined) details.explanation = directive.explanation;
		if (Object.keys(details).length > 0) delta.stop_details = details;
		await streamEvent({ type: "message_delta", delta, usage: {} });
		await streamEvent({ type: "message_stop" });
		continue;
	}
	if (directive.fake === "tool-batch") {
		const calls = (directive.calls ?? []).map((call) => ({
			...call,
			streamName: call.streamName ?? (call.bare ? call.name : "mcp__learnharness__" + call.name),
		}));
		await streamToolBatch(calls);
		continue;
	}
	if (directive.fake === "cancel-call") {
		const rpcId = pendingIds.get(directive.id);
		if (rpcId !== undefined) {
			await new Promise((resolve) => setTimeout(resolve, 20));
			mcpPost({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: rpcId } }, mcpConfig.headers).catch(() => {});
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		continue;
	}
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
		const started = mcpCallStart(directive);
		pending.push(started.promise);
		pendingIds.set(directive.id, started.rpcId);
		await new Promise((resolve) => setTimeout(resolve, 5));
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
