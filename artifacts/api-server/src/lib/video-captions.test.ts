import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isVideoCaptionDocument,
  parseVideoCaptionLanguage,
  splitTranscriptIntoCues,
  toWebVtt,
} from "./video-captions";

test("caption language parsing accepts supported translation codes only", () => {
  assert.equal(parseVideoCaptionLanguage("auto"), "auto");
  assert.equal(parseVideoCaptionLanguage("es"), "es");
  assert.equal(parseVideoCaptionLanguage("xx"), null);
  assert.equal(parseVideoCaptionLanguage(null), null);
});

test("transcript sentences become bounded, timed cues", () => {
  const cues = splitTranscriptIntoCues(
    "First sentence. A much longer second sentence that should still be represented with a useful subtitle line.",
    10,
    20,
  );
  assert.equal(cues.length, 2);
  assert.equal(cues[0]?.start, 10);
  assert.ok(cues[0]!.end > cues[0]!.start);
  assert.equal(cues.at(-1)?.end, 30);
  assert.ok(cues.every((cue) => cue.text.length <= 96));
});

test("WebVTT keeps cue timestamps and escaped timing arrows valid", () => {
  const vtt = toWebVtt([{ start: 1.25, end: 2.5, text: "Wait --> go." }]);
  assert.match(vtt, /^WEBVTT\n\n1\n00:00:01\.250 --> 00:00:02\.500\nWait → go\.\n$/);
});

test("caption cache documents reject malformed cue records", () => {
  assert.equal(
    isVideoCaptionDocument({
      version: 1,
      language: "en",
      sourceLanguage: "auto",
      cues: [{ start: 0, end: 1, text: "hello" }],
      vtt: "WEBVTT",
    }),
    true,
  );
  assert.equal(
    isVideoCaptionDocument({
      version: 1,
      language: "en",
      sourceLanguage: "auto",
      cues: [{ start: "0", end: 1, text: "hello" }],
      vtt: "WEBVTT",
    }),
    false,
  );
});
