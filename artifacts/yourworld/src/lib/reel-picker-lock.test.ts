import assert from "node:assert/strict";
import { test } from "node:test";
import { withReelPickerLock } from "./reel-picker-lock";

test("a repeated Reel picker tap is ignored while the first selection is active", async () => {
  const lock = { current: false };
  let finishFirst!: (value: string) => void;
  let secondOperationStarted = false;
  const first = withReelPickerLock(
    lock,
    () =>
      new Promise<string>((resolve) => {
        finishFirst = resolve;
      }),
  );

  const second = await withReelPickerLock(lock, async () => {
    secondOperationStarted = true;
    return "unexpected";
  });

  assert.deepEqual(second, { started: false });
  assert.equal(secondOperationStarted, false);
  assert.equal(lock.current, true);
  finishFirst("selected");
  assert.deepEqual(await first, { started: true, value: "selected" });
  assert.equal(lock.current, false);
});

test("the Reel picker lock is released after cancellation or an error", async () => {
  const lock = { current: false };

  const cancelled = await withReelPickerLock(lock, async () => null);
  assert.deepEqual(cancelled, { started: true, value: null });
  assert.equal(lock.current, false);

  await assert.rejects(
    withReelPickerLock(lock, async () => {
      throw new Error("picker failed");
    }),
    /picker failed/,
  );
  assert.equal(lock.current, false);
});
