import assert from "node:assert/strict";
import test from "node:test";
import {
  canCachePublicScreenImage,
  ScreenImageBlobLru,
} from "./screen-image-cache";

test("screen image LRU refreshes usage order and evicts within its byte limit", () => {
  const cache = new ScreenImageBlobLru(6, 2);
  const first = new Blob(["aaa"]);
  const second = new Blob(["bbb"]);
  const third = new Blob(["ccc"]);

  cache.set("first", first);
  cache.set("second", second);
  assert.equal(cache.get("first"), first);
  cache.set("third", third);

  assert.equal(cache.get("first"), first);
  assert.equal(cache.get("second"), null);
  assert.equal(cache.get("third"), third);
});

test("screen image cache skips oversized blobs and supports clearing", () => {
  const cache = new ScreenImageBlobLru(2, 3);
  cache.set("large", new Blob(["too large"]));
  assert.equal(cache.get("large"), null);

  cache.set("small", new Blob(["ok"]));
  cache.clear();
  assert.equal(cache.get("small"), null);
});

test("only public image URLs are eligible for app memory caching", () => {
  assert.equal(
    canCachePublicScreenImage(
      "https://example.supabase.co/storage/v1/object/public/avatars/user.webp",
    ),
    true,
  );
  assert.equal(
    canCachePublicScreenImage(
      "https://example.supabase.co/storage/v1/object/sign/private/user.webp?token=secret",
    ),
    false,
  );
  assert.equal(
    canCachePublicScreenImage(
      "https://videodelivery.net/abc/thumbnails/thumbnail.jpg",
    ),
    true,
  );
  assert.equal(
    canCachePublicScreenImage(
      "https://videodelivery.net/token/abc/thumbnails/thumbnail.jpg",
    ),
    false,
  );
});
