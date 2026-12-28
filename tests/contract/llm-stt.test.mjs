import assert from "node:assert/strict";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { startFakeSttServer } from "./lib/fake-stt.mjs";
import { call } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const PCM = Buffer.from([0x01, 0x00, 0x02, 0x00]);

function configHeader(config) {
	return encodeURIComponent(
		JSON.stringify({
			engine: "custom",
			language: "en-US",
			customBaseUrl: "",
			customModel: "",
			groqModel: "whisper-large-v3-turbo",
			...config,
		}),
	);
}

function multipartField(text, name) {
	const match = new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r\\n]*)`).exec(text);
	return match ? match[1] : undefined;
}

async function saveDictation(base, settings) {
	const saved = await call(base, "PUT", "/api/settings/dictation", { body: settings });
	assertJsonResponse(saved);
	return saved.body.settings.dictation;
}

test("POST /api/stt/transcribe/custom uploads WAV audio and returns the fake transcript", { skip }, async () => {
	const stt = await startFakeSttServer();
	try {
		await withCaseServer("stt-custom-ok", {}, async (server) => {
			const base = server.url;
			const settings = {
				engine: "custom",
				language: "en-US",
				customBaseUrl: stt.baseUrl,
				customModel: "whisper-large-v3",
			};
			const stored = await saveDictation(base, settings);
			assert.equal(stored.engine, "custom");
			assert.equal(stored.customBaseUrl, stt.baseUrl);
			assert.equal(stored.customModel, "whisper-large-v3");

			const header = configHeader(settings);
			const ok = await call(base, "POST", "/api/stt/transcribe/custom", {
				body: PCM,
				raw: true,
				headers: { "content-type": "application/octet-stream", "x-dictation-config": header },
			});
			assertJsonResponse(ok);
			assert.equal(ok.headers.get("cache-control"), "no-store");
			assert.deepEqual(ok.body, { text: "fake transcript" });
			assert.equal(stt.state.requests.length, 1);
			const upstream = stt.state.requests[0];
			assert.equal(upstream.headers.authorization, undefined);
			assert.match(upstream.contentType, /^multipart\/form-data; boundary=/);
			assert.equal(multipartField(upstream.text, "model"), "whisper-large-v3");
			assert.equal(multipartField(upstream.text, "response_format"), "json");
			assert.equal(multipartField(upstream.text, "language"), "en");
			assert.ok(upstream.text.includes('filename="dictation.wav"'), "expected the generated WAV upload");
			const riff = upstream.raw.indexOf(Buffer.from("RIFF"));
			assert.ok(riff >= 0, "expected a RIFF header");
			assert.equal(upstream.raw.subarray(riff + 8, riff + 12).toString("ascii"), "WAVE");
			assert.equal(upstream.raw.readUInt32LE(riff + 24), 16000);
			assert.equal(upstream.raw.readUInt32LE(riff + 40), PCM.length);
			assert.deepEqual([...upstream.raw.subarray(riff + 44, riff + 44 + PCM.length)], [...PCM]);

			const multiSettings = { ...settings, language: "multi" };
			await saveDictation(base, multiSettings);
			stt.enqueue({ body: { text: "second transcript" } });
			const multi = await call(base, "POST", "/api/stt/transcribe/custom", {
				body: PCM,
				raw: true,
				headers: { "content-type": "application/octet-stream", "x-dictation-config": configHeader(multiSettings) },
			});
			assertJsonResponse(multi);
			assert.deepEqual(multi.body, { text: "second transcript" });
			assert.equal(stt.state.requests.length, 2);
			assert.equal(multipartField(stt.state.requests[1].text, "language"), undefined);
		});
	} finally {
		await stt.close();
	}
});

test("POST /api/stt/transcribe/custom maps upstream failures and invalid responses to 502", { skip }, async () => {
	const stt = await startFakeSttServer();
	try {
		await withCaseServer("stt-custom-errors", {}, async (server) => {
			const base = server.url;
			const settings = {
				engine: "custom",
				language: "en-US",
				customBaseUrl: stt.baseUrl,
				customModel: "whisper-large-v3",
			};
			await saveDictation(base, settings);
			const header = configHeader(settings);
			const send = () =>
				call(base, "POST", "/api/stt/transcribe/custom", {
					body: PCM,
					raw: true,
					headers: { "content-type": "application/octet-stream", "x-dictation-config": header },
				});

			stt.enqueue({ status: 500 });
			const upstreamError = await send();
			assertJsonResponse(upstreamError, 502);
			assert.equal(upstreamError.headers.get("cache-control"), "no-store");
			assert.deepEqual(upstreamError.body, { message: "Custom transcription server transcription failed (500)." });

			stt.enqueue({ body: { text: 123 } });
			const invalid = await send();
			assertJsonResponse(invalid, 502);
			assert.deepEqual(invalid.body, { message: "Custom transcription server returned an invalid transcription." });

			stt.enqueue({ rawBody: "not json" });
			const malformed = await send();
			assertJsonResponse(malformed, 502);
			assert.deepEqual(malformed.body, {
				message: "Transcription could not be completed. Check your dictation provider settings and try again.",
			});

			const unreachable = {
				...settings,
				customBaseUrl: "http://127.0.0.1:1",
			};
			await saveDictation(base, unreachable);
			const refused = await call(base, "POST", "/api/stt/transcribe/custom", {
				body: PCM,
				raw: true,
				headers: { "content-type": "application/octet-stream", "x-dictation-config": configHeader(unreachable) },
			});
			assertJsonResponse(refused, 502);
			assert.deepEqual(refused.body, {
				message: "Transcription could not be completed. Check your dictation provider settings and try again.",
			});
			assert.equal(stt.state.requests.length, 3);
		});
	} finally {
		await stt.close();
	}
});

test("POST /api/stt/transcribe/custom refuses stale settings, bad audio, and missing configuration", { skip }, async () => {
	const stt = await startFakeSttServer();
	try {
		await withCaseServer("stt-custom-refusals", {}, async (server) => {
			const base = server.url;
			const settings = {
				engine: "custom",
				language: "en-US",
				customBaseUrl: stt.baseUrl,
				customModel: "whisper-large-v3",
			};
			await saveDictation(base, settings);
			const header = configHeader(settings);
			const post = (body, headers) =>
				call(base, "POST", "/api/stt/transcribe/custom", { body, raw: true, headers });

			const wrongType = await post(PCM, { "content-type": "audio/wav", "x-dictation-config": header });
			assertJsonResponse(wrongType, 415);
			assert.deepEqual(wrongType.body, { message: "Expected PCM audio." });

			const missingHeader = await post(PCM, { "content-type": "application/octet-stream" });
			assertJsonResponse(missingHeader, 400);
			assert.deepEqual(missingHeader.body, { message: "Invalid recording settings." });

			const wrongEngine = await post(PCM, {
				"content-type": "application/octet-stream",
				"x-dictation-config": configHeader({ ...settings, engine: "openai" }),
			});
			assertJsonResponse(wrongEngine, 400);
			assert.deepEqual(wrongEngine.body, { message: "Invalid recording settings." });

			const empty = await post(Buffer.alloc(0), {
				"content-type": "application/octet-stream",
				"x-dictation-config": header,
			});
			assertJsonResponse(empty, 400);
			assert.deepEqual(empty.body, { message: "Invalid PCM audio." });

			const odd = await post(Buffer.from([1, 2, 3]), {
				"content-type": "application/octet-stream",
				"x-dictation-config": header,
			});
			assertJsonResponse(odd, 400);
			assert.deepEqual(odd.body, { message: "Invalid PCM audio." });

			const valid = await post(PCM, {
				"content-type": "application/octet-stream",
				"x-dictation-config": header,
			});
			assertJsonResponse(valid, 200);
			assert.equal(stt.state.requests.length, 1);

			const bogus = await call(base, "POST", "/api/stt/transcribe/bogus", {
				body: PCM,
				raw: true,
				headers: { "content-type": "application/octet-stream", "x-dictation-config": header },
			});
			assertJsonResponse(bogus, 404);
			assert.deepEqual(bogus.body, { message: "Unknown batch dictation engine." });

			const deepgram = await call(base, "POST", "/api/stt/transcribe/deepgram", {
				body: PCM,
				raw: true,
				headers: { "content-type": "application/octet-stream", "x-dictation-config": header },
			});
			assertJsonResponse(deepgram, 404);
			assert.deepEqual(deepgram.body, { message: "Unknown batch dictation engine." });

			const changed = { ...settings, customModel: "other-model" };
			await saveDictation(base, changed);
			const stale = await post(PCM, {
				"content-type": "application/octet-stream",
				"x-dictation-config": header,
			});
			assertJsonResponse(stale, 409);
			assert.deepEqual(stale.body, {
				message: "Dictation settings changed during recording. Record again with the current settings.",
			});

			const unconfigured = { engine: "custom", language: "en-US", customBaseUrl: "", customModel: "" };
			await saveDictation(base, unconfigured);
			const missingConfig = await post(PCM, {
				"content-type": "application/octet-stream",
				"x-dictation-config": configHeader(unconfigured),
			});
			assertJsonResponse(missingConfig, 503);
			assert.deepEqual(missingConfig.body, {
				message: "Configure the custom transcription server and model in Settings first.",
			});

			assert.equal(stt.state.requests.length, 1, "refusals must not reach the upstream server");
		});
	} finally {
		await stt.close();
	}
});
