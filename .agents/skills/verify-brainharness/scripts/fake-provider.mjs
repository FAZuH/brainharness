import * as fs from "node:fs";
import { startFakeAiServer } from "../../../../tests/contract/lib/fake-ai.mjs";

const fake = await startFakeAiServer();
fs.writeFileSync(process.argv[2], fake.baseUrl);
