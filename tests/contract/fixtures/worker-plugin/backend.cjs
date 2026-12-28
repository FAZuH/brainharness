exports.activate = (ctx) => {
	ctx.workers.register({
		id: "echo",
		instructions: "You are a worker fixture.",
		resultSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
	});
	ctx.handle("start", (input) => {
		const snapshot = ctx.workers.start("echo", {
			requestId: input.requestId,
			input: {},
			prompt: "Worker fixture prompt",
			model: { provider: "custom", id: "fake-tutor-1" },
			purpose: "background",
		});
		return { id: snapshot.id, status: snapshot.status };
	});
	ctx.handle("get", (input) => {
		const snapshot = ctx.workers.get(input.id);
		return { id: snapshot.id, status: snapshot.status, error: snapshot.error ?? null };
	});
};
