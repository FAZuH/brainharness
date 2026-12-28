import * as crypto from "node:crypto";

/** Resolve a reproducible scenario seed: CONTRACT_SEED when set, else random. */
export function resolveSeed(name) {
	const raw = process.env.CONTRACT_SEED;
	let seed;
	if (raw !== undefined && raw.trim() !== "") {
		const parsed = Number(raw);
		if (!Number.isInteger(parsed) || parsed < 0 || parsed > 0xffffffff) {
			throw new Error(`CONTRACT_SEED must be an integer in [0, 4294967295], got "${raw}"`);
		}
		seed = parsed;
	} else {
		seed = crypto.randomInt(0, 0x100000000);
	}
	console.log(`[scenario] ${name} seed=${seed}`);
	return seed;
}

/** Deterministic 32-bit PRNG (mulberry32). */
export function mulberry32(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
