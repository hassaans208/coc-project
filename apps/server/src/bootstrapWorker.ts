/** apps/worker's equivalent of bootstrapApi.ts — see that file's comment for why this has to be a side-effect import, listed first, rather than a function called later. */
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startTracing } from "./tracing.js";
import { initSentry } from "./sentry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

startTracing("worker");
initSentry("worker");
