import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isLongVideoCaptionDocument,
  longVideoCaptionLanguageLabel,
  longVideoCaptionTextAtTime,
  lockedProfileCaptionLanguage,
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

test("locked profile countries resolve to a supported primary-language caption track", () => {
  assert.equal(lockedProfileCaptionLanguage("India", true), "hi");
  assert.equal(lockedProfileCaptionLanguage("Spain", true), "es");
  assert.equal(lockedProfileCaptionLanguage("Argentina", true), "es");
  assert.equal(lockedProfileCaptionLanguage("United States", true), "en");
  assert.equal(lockedProfileCaptionLanguage("India", false), null);
  assert.equal(lockedProfileCaptionLanguage("Japan", true), "en");
});

test("timed JSON captions resolve synchronously at the current playback time", () => {
  const document = {
    version: 1 as const,
    language: "en" as const,
    sourceLanguage: "auto" as const,
    cues: [
      { start: 0, end: 1.5, text: "First line." },
      { start: 1.5, end: 3, text: "Second line." },
    ],
    vtt: "WEBVTT\n",
  };

  assert.equal(longVideoCaptionTextAtTime(document, 0), "First line.");
  assert.equal(longVideoCaptionTextAtTime(document, 2), "Second line.");
  assert.equal(longVideoCaptionTextAtTime(document, 3), "");
  assert.equal(longVideoCaptionTextAtTime(document, Number.NaN), "");
});
