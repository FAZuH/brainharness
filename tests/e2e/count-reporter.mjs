export default class CountReporter {
	tests = new Set();

	onTestEnd(test) {
		this.tests.add(test);
	}

	onEnd() {
		const counts = { pass: 0, "expected-fail": 0, fail: 0, skipped: 0 };
		for (const test of this.tests) {
			const outcome = test.outcome();
			if (outcome === "skipped") counts.skipped += 1;
			else if (outcome !== "expected") counts.fail += 1;
			else counts[test.expectedStatus === "failed" ? "expected-fail" : "pass"] += 1;
		}
		console.log(`\nserver ${process.env.BH_SERVER || "blood"}: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}`);
	}
}
