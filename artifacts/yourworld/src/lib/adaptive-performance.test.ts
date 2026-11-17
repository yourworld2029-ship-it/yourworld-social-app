import test from "node:test";
import assert from "node:assert/strict";
import {
  applyObservedMediaNetworkQuality,
  allowsSpeculativeMediaPrefetch,
  classifyDeviceCapability,
  classifyNetworkQuality,
  getAdaptivePerformanceSnapshot,
  reportAdaptiveMediaBandwidth,
  resetAdaptiveMediaBandwidth,
} from "./adaptive-performance";

test("adaptive network quality follows fast, normal, weak, and offline transitions", () => {
  assert.equal(
    classifyNetworkQuality({ online: true, effectiveType: "5g", downlink: 25, rtt: 40 }),
    "fast",
  );
  assert.equal(
    classifyNetworkQuality({ online: true, effectiveType: "5g", downlink: 2, rtt: 260 }),
    "normal",
  );
  assert.equal(classifyNetworkQuality({ online: true, effectiveType: "5g" }), "normal");
  assert.equal(
    classifyNetworkQuality({ online: true, effectiveType: "4g", downlink: 5, rtt: 180 }),
    "normal",
  );
  assert.equal(
    classifyNetworkQuality({ online: true, effectiveType: "4g", downlink: 1.3, rtt: 260 }),
    "weak",
  );
  assert.equal(
    classifyNetworkQuality({ online: true, effectiveType: "4g", downlink: 4, rtt: 500 }),
    "weak",
  );
  assert.equal(
    classifyNetworkQuality({ online: true, effectiveType: "5g", downlink: 4, rtt: 500 }),
    "weak",
  );
  assert.equal(
    classifyNetworkQuality({ online: true, effectiveType: "4g", downlink: 0.8, rtt: 700 }),
    "weak",
  );
  assert.equal(classifyNetworkQuality({ online: false }), "offline");
});

test("low-memory phones are constrained even with eight CPU cores", () => {
  assert.equal(classifyDeviceCapability(2, 8), "constrained");
  assert.equal(classifyDeviceCapability(3, 8), "constrained");
  assert.equal(classifyDeviceCapability(4, 8), "constrained");
  assert.equal(classifyDeviceCapability(NaN, 4), "constrained");
  assert.equal(classifyDeviceCapability(8, 8), "capable");
});

test("observed media throughput overrides optimistic weak-network labels", () => {
  assert.equal(
    applyObservedMediaNetworkQuality("fast", {
      bandwidthBps: 520_000,
      sampleAgeMs: 1_000,
      healthySamples: 0,
    }),
    "weak",
  );
  assert.equal(
    applyObservedMediaNetworkQuality("weak", {
      bandwidthBps: 1_400_000,
      sampleAgeMs: 1_000,
      healthySamples: 0,
    }), "weak",
  );
  assert.equal(
    applyObservedMediaNetworkQuality("weak", {
      bandwidthBps: 1_800_000,
      sampleAgeMs: 1_000,
      healthySamples: 3,
    }), "normal",
  );
  assert.equal(
    applyObservedMediaNetworkQuality("normal", {
      bandwidthBps: 10_000_000,
      sampleAgeMs: 1_000,
      healthySamples: 3,
    }),
    "fast",
  );
});

test("network adaptation ignores stale speed samples and immediately responds to stalls", () => {
  assert.equal(
    applyObservedMediaNetworkQuality("normal", {
      bandwidthBps: 400_000,
      sampleAgeMs: 61_000,
      healthySamples: 0,
    }),
    "normal",
  );
  assert.equal(
    applyObservedMediaNetworkQuality("fast", {
      bandwidthBps: 10_000_000,
      sampleAgeMs: 0,
      healthySamples: 3,
      stalled: true,
    }),
    "weak",
  );
});

test("measured throughput does not override the user's Data Saver setting", () => {
  assert.equal(
    applyObservedMediaNetworkQuality("weak", {
      bandwidthBps: 12_000_000,
      sampleAgeMs: 0,
      healthySamples: 3,
      saveData: true,
    }),
    "weak",
  );
});

test("speculative media prefetch only runs on fast links without Data Saver", () => {
  assert.equal(allowsSpeculativeMediaPrefetch({ networkQuality: "fast", saveData: false }), true);
  assert.equal(allowsSpeculativeMediaPrefetch({ networkQuality: "normal", saveData: false }), false);
  assert.equal(allowsSpeculativeMediaPrefetch({ networkQuality: "weak", saveData: false }), false);
  assert.equal(allowsSpeculativeMediaPrefetch({ networkQuality: "fast", saveData: true }), false);
});

test("clearing a previous network measurement stops it from masking a slow new link", () => {
  reportAdaptiveMediaBandwidth(9_000_000);
  reportAdaptiveMediaBandwidth(9_000_000);
  reportAdaptiveMediaBandwidth(9_000_000);
  assert.equal(getAdaptivePerformanceSnapshot().networkQuality, "fast");

  reportAdaptiveMediaBandwidth(500_000);
  assert.equal(getAdaptivePerformanceSnapshot().networkQuality, "weak");

  reportAdaptiveMediaBandwidth(9_000_000);
  resetAdaptiveMediaBandwidth();

  assert.equal(getAdaptivePerformanceSnapshot().networkQuality, "normal");
});