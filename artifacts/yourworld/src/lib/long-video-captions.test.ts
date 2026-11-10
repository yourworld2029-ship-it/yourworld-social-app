import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isLongVideoCaptionDocument,
  longVideoCaptionLanguageLabel,
} from "./long-video-captions";

test("long-video caption documents validate language, VTT and timed cues", () => {
  assert.equal(
    isLongVideoCaptionDocument({
      version: 1,
      language: "fr",
      sourceLanguage: "auto",
      cues: [{ start: 0, end: 2, text: "Bonjour." }],
      vtt: "WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.000\nBonjour.\n",
    }),
    true,
  );
  assert.equal(
    isLongVideoCaptionDocument({
      version: 1,
      language: "xx",
      sourceLanguage: "auto",
      cues: [],
      vtt: "WEBVTT\n",
    }),
    false,
  );
});

test("caption language labels are available for the player selection sheet", () => {
  assert.equal(longVideoCaptionLanguageLabel("auto"), "Original (auto-detect)");
  assert.equal(longVideoCaptionLanguageLabel("es"), "Spanish");
});
