/**
 * A side-effect-only module, deliberately the very first import in
 * index.ts — loading env vars and starting tracing (if configured) has to
 * happen before anything else imports mongoose/express/ioredis, since
 * OTel's MongoDB/Express/ioredis instrumentation patches those modules'
 * exports and can't retroactively patch a reference something else
 * already captured. Calling this logic from inside a function (even as
 * the first statement in index.ts's own body) is too late: all of
 * index.ts's own import statements are already fully resolved — including
 * `import mongoose from "mongoose"` further down the file — before any of
 * its function-body code runs at all. A side-effect import, listed first,
 * is the only ordering that actually works.
 */
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startTracing } from "./tracing.js";
import { initSentry } from "./sentry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

startTracing("api");
initSentry("api");
