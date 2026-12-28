/**
 * Regenerates the checked-in OpenAPI snapshot served at `/openapi.json`
 * from the Effect HttpApi contract in packages/protocol.
 *
 * Run: npm run generate:openapi
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { OpenApi } from "effect/http-api";
import { Api } from "@brainharness/protocol/api";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "packages", "server", "openapi.json");
const spec = OpenApi.fromApi(Api);
fs.writeFileSync(OUT, `${JSON.stringify(spec)}\n`);
