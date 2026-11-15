import test from "node:test";
import assert from "node:assert/strict";
import {
  callVideoConstraints,
  callVideoScaleTo240p,
  classifyCallNetwork,
  collectCallNetworkMetrics,
  collectCallPacketLoss,
  optimizeCallSdp,
  preferHardwareFriendlyCallVideoCodecs,
  prioritizeCallAudioSender,
  setCallVideoTransmissionPaused,
  tuneCallVideoSender,
} from "./webrtc-media";

function fakeSender(kind: "audio" | "video", width = 1280, height = 720) {
  let parameters = {
    encodings: [{}],
    codecs: [],
    headerExtensions: [],
    rtcp: {},
    transactionId: "test",
  } as RTCRtpSendParameters;
  const sender = {
    track: { kind, getSettings: () => ({ width, height }) },
    getParameters: () => structuredClone(parameters),
    setParameters: async (next: RTCRtpSendParameters) => {
      parameters = structuredClone(next);
    },
  } as unknown as RTCRtpSender;
  return { sender, parameters: () => parameters };
}

test("call loss thresholds preserve a recovery hysteresis band", () => {
  assert.equal(classifyCallNetwork(null, null), "unknown");
  assert.equal(classifyCallNetwork(0.01, 0.02), "healthy");
  assert.equal(classifyCallNetwork(0.01, 0.05), "unknown");
  assert.equal(classifyCallNetwork(0.08, 0), "degraded");
  assert.equal(classifyCallNetwork(0, 0.25), "critical");
  assert.equal(classifyCallNetwork(Number.NaN, null), "unknown");
});

test("call quality uses selected ICE-pair throughput and round-trip time", () => {
  const metrics = collectCallNetworkMetrics([
    {
      type: "candidate-pair",
      state: "succeeded",
      selected: true,
      currentRoundTripTime: 0.75,
      availableOutgoingBitrate: 420_000,
    },
    { type: "inbound-rtp", kind: "audio", jitter: 0.14 },
    {
      type: "candidate-pair",
      state: "failed",
      selected: true,
      currentRoundTripTime: 0.01,
      availableOutgoingBitrate: 8_000_000,
    },
  ]);
  assert.deepEqual(metrics, {
    roundTripTimeMs: 750,
    jitterMs: 140,
    availableOutgoingBitrate: 420_000,
  });
  assert.equal(classifyCallNetwork(null, null, metrics), "degraded");
  assert.equal(
    classifyCallNetwork(null, null, {
      roundTripTimeMs: 1_600,
      jitterMs: null,
      availableOutgoingBitrate: 120_000,
    }),
    "critical",
  );
  assert.equal(
    classifyCallNetwork(null, null, {
      roundTripTimeMs: 80,
      jitterMs: 15,
      availableOutgoingBitrate: 2_000_000,
    }),
    "healthy",
  );
});

test("incoming packet loss uses interval deltas rather than lifetime totals", () => {
  const counters = new Map<string, { received: number; lost: number }>();
  const first = [{ id: "v", type: "inbound-rtp", kind: "video", packetsReceived: 900, packetsLost: 100 }];
  assert.deepEqual(collectCallPacketLoss(first, counters), { audio: null, video: null });
  const next = [{ ...first[0], packetsReceived: 990, packetsLost: 110 }];
  assert.equal(collectCallPacketLoss(next, counters).video, 0.1);
  assert.equal(collectCallPacketLoss(next, counters).video, null);
  assert.equal(collectCallPacketLoss([{ ...first[0], packetsReceived: 1090, packetsLost: 110 }], counters).video, 0);
});

test("counter resets and negative loss corrections do not manufacture packet loss", () => {
  const counters = new Map([["v", { received: 1000, lost: 10 }]]);
  const reports = [{ id: "v", type: "inbound-rtp", kind: "video", packetsReceived: 5, packetsLost: -1 }];
  assert.equal(collectCallPacketLoss(reports, counters).video, null);
});

test("remote reports distinguish audio and video and ignore stale RTCP samples", () => {
  const counters = new Map<string, { received: number; lost: number; timestamp?: number }>();
  const reports = [
    { id: "a", type: "remote-inbound-rtp", mediaType: "audio", fractionLost: 0.1, timestamp: 1 },
    { id: "v", type: "remote-inbound-rtp", kind: "video", fractionLost: 0.3, timestamp: 1 },
  ];
  assert.deepEqual(collectCallPacketLoss(reports, counters), { audio: 0.1, video: 0.3 });
  assert.deepEqual(collectCallPacketLoss(reports, counters), { audio: null, video: null });
});

test("240p scaling supports both landscape and portrait without upscaling", () => {
  assert.equal(callVideoScaleTo240p(fakeSender("video").sender.track), 1280 / 426);
  assert.equal(callVideoScaleTo240p(fakeSender("video", 1080, 1920).sender.track), 1920 / 426);
  assert.equal(callVideoScaleTo240p(fakeSender("video", 160, 120).sender.track), 1);
  assert.equal(callVideoScaleTo240p(null), 3);
});

test("video capture requests true 720p HD before its compatible SD fallback", () => {
  assert.deepEqual(callVideoConstraints("user"), {
    width: { ideal: 1280, min: 720 },
    height: { ideal: 720, min: 480 },
    frameRate: { ideal: 24, max: 24 },
    facingMode: { ideal: "user" },
  });
});

test("normal call video uses a 950kbps 720p maintain-resolution profile", async () => {
  const fake = fakeSender("video");
  await tuneCallVideoSender(fake.sender, false);
  const parameters = fake.parameters();
  const encoding = parameters.encodings[0] as RTCRtpEncodingParameters & { minBitrate?: number };
  assert.equal(encoding.minBitrate, 250_000);
  assert.equal(encoding.maxBitrate, 950_000);
  assert.equal(encoding.maxFramerate, 24);
  assert.equal(encoding.scaleResolutionDownBy, 1);
  assert.equal(parameters.degradationPreference, "maintain-resolution");
});

test("weak-network calls keep the HD bitrate cap and resolution preference", async () => {
  const fake = fakeSender("video");
  await tuneCallVideoSender(fake.sender, true);
  const parameters = fake.parameters();
  const encoding = parameters.encodings[0] as RTCRtpEncodingParameters & { minBitrate?: number };
  assert.equal(encoding.minBitrate, 250_000);
  assert.equal(encoding.maxBitrate, 950_000);
  assert.equal(encoding.maxFramerate, 24);
  assert.equal(encoding.scaleResolutionDownBy, 1);
  assert.equal(encoding.priority, "high");
  assert.equal(encoding.networkPriority, "low");
  assert.equal(parameters.degradationPreference, "maintain-resolution");
});

test("unsupported minimum-bitrate fields fall back without losing the 950kbps cap", async () => {
  let parameters = {
    encodings: [{}],
    codecs: [],
    headerExtensions: [],
    rtcp: {},
    transactionId: "test",
  } as RTCRtpSendParameters;
  const sender = {
    track: { kind: "video", getSettings: () => ({ width: 1280, height: 720 }) },
    getParameters: () => structuredClone(parameters),
    setParameters: async (next: RTCRtpSendParameters) => {
      if (next.encodings.some((encoding) => "minBitrate" in encoding)) {
        throw new TypeError("minBitrate is unsupported");
      }
      parameters = structuredClone(next);
    },
  } as unknown as RTCRtpSender;

  await tuneCallVideoSender(sender);
  assert.equal(parameters.encodings[0].maxBitrate, 950_000);
  assert.equal(parameters.degradationPreference, "maintain-resolution");
});

test("call video prefers H.264 then VP9 while retaining compatibility codecs", () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "RTCRtpSender");
  const selected: string[] = [];
  Object.defineProperty(globalThis, "RTCRtpSender", {
    configurable: true,
    value: {
      getCapabilities: () => ({
        codecs: [
          { mimeType: "video/VP9" },
          { mimeType: "video/H264" },
          { mimeType: "video/rtx" },
          { mimeType: "video/VP8" },
        ],
      }),
    },
  });
  try {
    const peer = {
      getTransceivers: () => [{
        sender: { track: { kind: "video" } },
        setCodecPreferences: (codecs: Array<{ mimeType: string }>) => {
          selected.push(...codecs.map((codec) => codec.mimeType));
        },
      }],
    } as unknown as RTCPeerConnection;
    preferHardwareFriendlyCallVideoCodecs(peer);
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, "RTCRtpSender", originalDescriptor);
    } else {
      delete (globalThis as { RTCRtpSender?: unknown }).RTCRtpSender;
    }
  }
  assert.deepEqual(selected, ["video/H264", "video/VP9", "video/rtx", "video/VP8"]);
});

test("audio sender is capped at 24kbps with high voice priority", async () => {
  const fake = fakeSender("audio");
  await prioritizeCallAudioSender(fake.sender, true);
  assert.equal(fake.parameters().encodings[0].maxBitrate, 24_000);
  assert.equal(fake.parameters().encodings[0].priority, "high");
  await prioritizeCallAudioSender(fake.sender, false);
  assert.equal(fake.parameters().encodings[0].maxBitrate, 24_000);
});

test("call SDP caps video at 950kbps and enables Opus DTX at 24kbps", () => {
  const source = [
    "v=0",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111 0",
    "a=rtpmap:111 opus/48000/2",
    "a=fmtp:111 minptime=20;useinbandfec=0;usedtx=0;maxaveragebitrate=64000",
    "m=video 9 UDP/TLS/RTP/SAVPF 96",
    "a=rtpmap:96 VP8/90000",
    "a=fmtp:96 x-google-max-bitrate=2500",
    "",
  ].join("\r\n");
  const optimized = optimizeCallSdp(source);
  assert.match(optimized, /b=AS:950/);
  assert.match(optimized, /x-google-min-bitrate=250/);
  assert.match(optimized, /x-google-max-bitrate=950/);
  assert.match(optimized, /usedtx=1/);
  assert.match(optimized, /maxaveragebitrate=24000/);
  assert.doesNotMatch(optimized, /usedtx=0|maxaveragebitrate=64000/);
  assert.equal(optimizeCallSdp(optimized), optimized);
});

test("critical fallback suspends only video transmission and can resume it", async () => {
  const video = fakeSender("video");
  const audio = fakeSender("audio");
  await setCallVideoTransmissionPaused(video.sender, true);
  await setCallVideoTransmissionPaused(audio.sender, true);
  assert.equal(video.parameters().encodings[0].active, false);
  assert.equal(audio.parameters().encodings[0].active, undefined);
  await tuneCallVideoSender(video.sender, true);
  assert.equal(video.parameters().encodings[0].active, false);
  await setCallVideoTransmissionPaused(video.sender, false);
  assert.equal(video.parameters().encodings[0].active, true);
});
