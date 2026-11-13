import assert from "node:assert/strict";
import test from "node:test";
import {
  isNativeVideoPreparationInProgress,
  withNativeVideoPreparationLock,
} from "./native-video-preparation-lock";

test("preparation lock releases after optimizer failure", async () => {
  await assert.rejects(
    withNativeVideoPreparationLock(
      async () => {
        throw new Error("optimizer failed");
      },
      async () => undefined,
    ),
    /optimizer failed/,
  );
  assert.equal(isNativeVideoPreparationInProgress(), false);

  assert.equal(
    await withNativeVideoPreparationLock(
      async () => "next selection accepted",
      async () => undefined,
    ),
    "next selection accepted",
  );
});

test("preparation lock releases on cancellation", async () => {
  await assert.rejects(
    withNativeVideoPreparationLock(
      async () => {
        throw new DOMException("cancelled", "AbortError");
      },
      async () => undefined,
    ),
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(isNativeVideoPreparationInProgress(), false);
});

test("preparation lock cancels and releases on timeout", async () => {
  let cancelled = false;
  await assert.rejects(
    withNativeVideoPreparationLock(
      () => new Promise<never>(() => undefined),
      async () => {
        cancelled = true;
      },
      5,
    ),
    /preparation timed out/i,
  );
  assert.equal(cancelled, true);
  assert.equal(isNativeVideoPreparationInProgress(), false);
});
