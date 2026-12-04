import { startCiMongoIfNeeded } from "./ciMongo.js";

let stop: (() => Promise<void>) | undefined;

export async function setup(): Promise<void> {
  stop = await startCiMongoIfNeeded();
}

export async function teardown(): Promise<void> {
  await stop?.();
}
