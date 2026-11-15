export type CallMediaMode = "audio" | "video";
export type CallFacingMode = "user" | "environment";

const PERMISSION_DENIED_ERROR_NAMES = new Set([
  "NotAllowedError",
  "PermissionDeniedError",
  "SecurityError",
]);

export class CallMediaPermissionError extends Error {
  constructor() {
    super("Microphone or camera permission was denied.");
    this.name = "CallMediaPermissionError";
  }
}

export function isCallMediaPermissionError(error: unknown): boolean {
  if (error instanceof CallMediaPermissionError) return true;
  if (!error || typeof error !== "object" || !("name" in error)) return false;
  return PERMISSION_DENIED_ERROR_NAMES.has(String(error.name));
}

const configuredIceServers = (() => {
  try {
    const value = import.meta.env.VITE_CALL_ICE_SERVERS_JSON as string | undefined;
    const parsed = value ? JSON.parse(value) : null;
    return Array.isArray(parsed) ? (parsed as RTCIceServer[]) : null;
  } catch {
    return null;
  }
})();

/**
 * Production TURN credentials must be short-lived and injected by the
 * deployment. The old public/demo relay credentials were intentionally
 * removed; STUN remains a safe development fallback.
 */
export const CALL_ICE_SERVERS: RTCIceServer[] = configuredIceServers ?? [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

export const CALL_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  sampleRate: 48_000,
  sampleSize: 16,
  channelCount: 1,
};

function callVideoCaptureProfiles(facingMode: CallFacingMode): MediaTrackConstraints[] {
  return [
    callVideoConstraints(facingMode),
    {
      facingMode: { ideal: facingMode },
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 24, max: 24 },
    },
  ];
}

export function callVideoConstraints(
  facingMode: CallFacingMode = "user",
): MediaTrackConstraints {
  return {
    width: { ideal: 1280, min: 720 },
    height: { ideal: 720, min: 480 },
    frameRate: { ideal: 24, max: 24 },
    facingMode: { ideal: facingMode },
  };
}

async function getFirstAvailableMedia(
  attempts: MediaStreamConstraints[],
): Promise<MediaStream> {
  let lastError: unknown = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      if (isCallMediaPermissionError(error)) {
        throw new CallMediaPermissionError();
      }
      lastError = error;
    }
  }
  throw lastError ?? new Error("Unable to access camera and microphone");
}

/**
 * Request the requested 720p HD profile first, then use the existing SD
 * fallback only on devices that cannot satisfy the HD minimum.
 */
export async function getCallMedia(
  mode: CallMediaMode,
  facingMode: CallFacingMode = "user",
): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This device does not support call media.");
  }

  try {
    // Let the WebView own the runtime permission request. On Android this is
    // forwarded through Capacitor's BridgeWebChromeClient to the system prompt.
    const stream = await getFirstAvailableMedia(
      mode === "video"
        ? callVideoCaptureProfiles(facingMode).map((video) => ({
            audio: true,
            video,
          }))
        : [{ audio: true, video: false }],
    );

    const audioTrack = stream.getAudioTracks()[0];
    if (audioTrack) {
      await audioTrack.applyConstraints(CALL_AUDIO_CONSTRAINTS).catch(() => undefined);
    }

    return stream;
  } catch (error) {
    if (isCallMediaPermissionError(error)) {
      throw new CallMediaPermissionError();
    }
    throw error;
  }
}

/**
 * Camera replacement must not request another microphone stream. Use the same
 * HD-first capture profile as initial setup.
 */
export function getCallVideo(
  facingMode: CallFacingMode = "user",
): Promise<MediaStream> {
  return getFirstAvailableMedia(
    callVideoCaptureProfiles(facingMode).map((video) => ({
      audio: false,
      video,
    })),
  );
}

type TunedEncoding = RTCRtpEncodingParameters & {
  minBitrate?: number;
  networkPriority?: "very-low" | "low" | "medium" | "high";
};

export type CallRtpStatsSample = {
  id?: string;
  type?: string;
  kind?: string;
  mediaType?: string;
  timestamp?: number;
  fractionLost?: number;
  packetsReceived?: number;
  packetsLost?: number;
  state?: string;
  selected?: boolean;
  nominated?: boolean;
  currentRoundTripTime?: number;
  availableOutgoingBitrate?: number;
  jitter?: number;
};

export type CallNetworkMetrics = {
  roundTripTimeMs: number | null;
  jitterMs: number | null;
  availableOutgoingBitrate: number | null;
};

export type CallPacketLoss = {
  audio: number | null;
  video: number | null;
};

export type CallNetworkTier = "healthy" | "degraded" | "critical" | "unknown";

export function collectCallPacketLoss(
  reports: readonly CallRtpStatsSample[],
  previousCounters: Map<string, { received: number; lost: number; timestamp?: number }>,
): CallPacketLoss {
  const loss: CallPacketLoss = { audio: null, video: null };
  for (const report of reports) {
    const kind = report.kind ?? report.mediaType;
    if (kind !== "audio" && kind !== "video") continue;

    let fraction: number | null = null;
    if (
      report.type === "remote-inbound-rtp" &&
      typeof report.fractionLost === "number" &&
      Number.isFinite(report.fractionLost)
    ) {
      const previous = report.id ? previousCounters.get(report.id) : undefined;
      if (
        typeof report.timestamp === "number" &&
        previous?.timestamp === report.timestamp
      ) continue;
      if (report.id) {
        previousCounters.set(report.id, {
          received: 0,
          lost: 0,
          timestamp: report.timestamp,
        });
      }
      fraction = report.fractionLost;
    } else if (
      report.type === "inbound-rtp" &&
      report.id &&
      typeof report.packetsReceived === "number" &&
      typeof report.packetsLost === "number"
    ) {
      const received = Math.max(0, report.packetsReceived);
      const lost = Math.max(0, report.packetsLost);
      const previous = previousCounters.get(report.id);
      previousCounters.set(report.id, { received, lost });
      if (previous) {
        const receivedDelta = Math.max(0, received - previous.received);
        const lostDelta = Math.max(0, lost - previous.lost);
        const total = receivedDelta + lostDelta;
        if (total > 0) fraction = lostDelta / total;
      }
    }

    if (fraction === null) continue;
    const safeFraction = Math.max(0, Math.min(1, fraction));
    loss[kind] = Math.max(loss[kind] ?? 0, safeFraction);
  }
  return loss;
}

export function collectCallNetworkMetrics(
  reports: readonly CallRtpStatsSample[],
): CallNetworkMetrics {
  let roundTripTimeMs: number | null = null;
  let jitterMs: number | null = null;
  let availableOutgoingBitrate: number | null = null;

  for (const report of reports) {
    if (
      report.type === "candidate-pair" &&
      report.state === "succeeded" &&
      (report.selected === true || report.nominated === true)
    ) {
      if (
        typeof report.currentRoundTripTime === "number" &&
        Number.isFinite(report.currentRoundTripTime) &&
        report.currentRoundTripTime >= 0
      ) {
        roundTripTimeMs = report.currentRoundTripTime * 1_000;
      }
      if (
        typeof report.availableOutgoingBitrate === "number" &&
        Number.isFinite(report.availableOutgoingBitrate) &&
        report.availableOutgoingBitrate > 0
      ) {
        availableOutgoingBitrate = report.availableOutgoingBitrate;
      }
    }

    if (
      report.type === "inbound-rtp" &&
      (report.kind === "audio" || report.mediaType === "audio") &&
      typeof report.jitter === "number" &&
      Number.isFinite(report.jitter) &&
      report.jitter >= 0
    ) {
      jitterMs = Math.max(jitterMs ?? 0, report.jitter * 1_000);
    }
  }

  return { roundTripTimeMs, jitterMs, availableOutgoingBitrate };
}

export function classifyCallNetwork(
  audioLoss: number | null,
  videoLoss: number | null,
  metrics: Partial<CallNetworkMetrics> = {},
): CallNetworkTier {
  const samples = [audioLoss, videoLoss].filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  const worstLoss = samples.length ? Math.max(...samples) : null;
  const rtt = metrics.roundTripTimeMs;
  const jitter = metrics.jitterMs;
  const outgoing = metrics.availableOutgoingBitrate;
  const hasMetrics = [rtt, jitter, outgoing].some(
    (value) => typeof value === "number" && Number.isFinite(value),
  );

  if (
    (worstLoss !== null && worstLoss >= 0.25) ||
    (typeof outgoing === "number" && outgoing < 180_000) ||
    (typeof rtt === "number" && rtt >= 1_500) ||
    (typeof jitter === "number" && jitter >= 300)
  ) {
    return "critical";
  }
  if (
    (worstLoss !== null && worstLoss >= 0.08) ||
    (typeof outgoing === "number" && outgoing < 800_000) ||
    (typeof rtt === "number" && rtt >= 600) ||
    (typeof jitter === "number" && jitter >= 120)
  ) {
    return "degraded";
  }
  if (worstLoss !== null && worstLoss <= 0.02) return "healthy";
  if (!samples.length && hasMetrics) {
    const metricsAreHealthy =
      (typeof outgoing !== "number" || outgoing >= 1_200_000) &&
      (typeof rtt !== "number" || rtt < 300) &&
      (typeof jitter !== "number" || jitter < 60);
    if (metricsAreHealthy) return "healthy";
  }
  return "unknown";
}

export function callVideoScaleTo240p(track?: MediaStreamTrack | null): number {
  const settings = track?.getSettings?.();
  const width = settings?.width ?? 0;
  const height = settings?.height ?? 0;
  if (width <= 0 || height <= 0) return 3;
  const portrait = height > width;
  const targetWidth = portrait ? 240 : 426;
  const targetHeight = portrait ? 426 : 240;
  return Math.max(1, width / targetWidth, height / targetHeight);
}

/**
 * Keep 720p resolution and 24fps with a 250-950kbps sender range. On browsers
 * that reject optional encoding fields, retry without networkPriority, then
 * without minBitrate while preserving the maximum bitrate and resolution.
 */
export async function tuneCallVideoSender(
  sender: RTCRtpSender,
  lowBandwidth = false,
): Promise<void> {
  if (sender.track?.kind !== "video") return;
  const current = sender.getParameters();
  const encodings = current.encodings?.length ? current.encodings : [{}];
  const tuned = encodings.map(
    (encoding) =>
      ({
        ...encoding,
        minBitrate: 250_000,
        maxBitrate: 950_000,
        maxFramerate: 24,
        priority: "high",
        networkPriority: lowBandwidth ? "low" : "high",
        scaleResolutionDownBy: 1,
      }) as TunedEncoding,
  );

  const applyParameters = async (encodingsToApply: RTCRtpEncodingParameters[]) => {
    const parameters = sender.getParameters();
    parameters.encodings = encodingsToApply;
    parameters.degradationPreference = "maintain-resolution";
    await sender.setParameters(parameters);
  };

  try {
    await applyParameters(tuned);
  } catch {
    try {
      await applyParameters(
        tuned.map(({ networkPriority: _networkPriority, ...encoding }) => encoding),
      );
    } catch {
      try {
        await applyParameters(
          tuned.map(({ networkPriority: _networkPriority, minBitrate: _minBitrate, ...encoding }) => encoding),
        );
      } catch {
        // Unsupported optional sender fields must not interrupt call media.
      }
    }
  }
}

/**
 * Prefer H.264, then VP9, while retaining every other codec as a compatibility
 * fallback. Actual hardware selection remains browser/device managed.
 */
export function preferHardwareFriendlyCallVideoCodecs(
  peerConnection: RTCPeerConnection,
): void {
  const capabilities = globalThis.RTCRtpSender?.getCapabilities?.("video");
  if (!capabilities?.codecs?.length) return;

  const h264 = capabilities.codecs.filter((codec) => /^video\/h264$/i.test(codec.mimeType));
  const vp9 = capabilities.codecs.filter((codec) => /^video\/vp9$/i.test(codec.mimeType));
  const preferred = [...h264, ...vp9];
  if (!preferred.length) return;
  const preferredSet = new Set(preferred);
  const codecs = [...preferred, ...capabilities.codecs.filter((codec) => !preferredSet.has(codec))];

  for (const transceiver of peerConnection.getTransceivers()) {
    if (transceiver.sender.track?.kind !== "video") continue;
    try {
      transceiver.setCodecPreferences(codecs);
    } catch {
      // Keep the browser's negotiated codec order if this runtime rejects it.
    }
  }
}

export function optimizeCallSdp(sdp: string) {
  const maxVideoKbps = 950;
  const startVideoKbps = 650;
  const minVideoKbps = 250;
  const lines = sdp.split(/\r?\n/);
  const qualityPayloads = new Set<string>();
  const opusPayloads = new Set<string>();
  const opusFmtpPayloads = new Set<string>();
  let mediaSection: "audio" | "video" | null = null;
  for (const line of lines) {
    if (line.startsWith("m=audio ")) mediaSection = "audio";
    else if (line.startsWith("m=video ")) mediaSection = "video";
    else if (line.startsWith("m=")) mediaSection = null;
    if (mediaSection !== "audio") continue;
    const rtpmap = /^a=rtpmap:(\d+)\s+([^/]+)\//i.exec(line);
    if (rtpmap && /^opus$/i.test(rtpmap[2])) opusPayloads.add(rtpmap[1]);
    const fmtp = /^a=fmtp:(\d+)\s+/.exec(line);
    if (fmtp && opusPayloads.has(fmtp[1])) opusFmtpPayloads.add(fmtp[1]);
  }

  let inVideoSection = false;
  let hasVideoBitrate = false;
  const output: string[] = [];
  for (const line of lines) {
    if (line.startsWith("m=")) inVideoSection = line.startsWith("m=video ");
    if (line.startsWith("m=audio ") && opusPayloads.size) {
      const parts = line.trim().split(/\s+/);
      const header = parts.slice(0, 3);
      const payloads = parts.slice(3);
      const orderedPayloads = [
        ...payloads.filter((payload) => opusPayloads.has(payload)),
        ...payloads.filter((payload) => !opusPayloads.has(payload)),
      ];
      output.push([...header, ...orderedPayloads].join(" "));
      continue;
    }
    if (inVideoSection && line.startsWith("m=video ")) {
      output.push(line);
      output.push(`b=AS:${maxVideoKbps}`);
      hasVideoBitrate = true;
      continue;
    }
    if (inVideoSection && line.startsWith("a=rtpmap:")) {
      const match = /^a=rtpmap:(\d+)\s+([^/]+)\//i.exec(line);
      if (match && /^(VP8|VP9|H264)$/i.test(match[2])) {
        qualityPayloads.add(match[1]);
      }
    }
    if (inVideoSection && line.startsWith("b=")) {
      if (line.startsWith("b=AS:")) {
        if (!hasVideoBitrate) output.push(`b=AS:${maxVideoKbps}`);
        hasVideoBitrate = true;
      } else {
        output.push(line);
      }
      continue;
    }
    if (inVideoSection && line.startsWith("a=fmtp:")) {
      const match = /^a=fmtp:(\d+)\s*(.*)$/.exec(line);
      if (match && qualityPayloads.has(match[1])) {
        const params = match[2]
          .split(";")
          .map((param) => param.trim())
          .filter((param) => param && !/^x-google-(?:start|min|max)-bitrate=/i.test(param));
        output.push(
          `a=fmtp:${match[1]} ${[...params, `x-google-start-bitrate=${startVideoKbps}`, `x-google-min-bitrate=${minVideoKbps}`, `x-google-max-bitrate=${maxVideoKbps}`].join(";")}`,
        );
        continue;
      }
    }
    if (!inVideoSection && opusPayloads.has((/^a=fmtp:(\d+)\s*/.exec(line) ?? [])[1] ?? "")) {
      const match = /^a=fmtp:(\d+)\s*(.*)$/.exec(line);
      if (match) {
        const params = match[2]
          .split(";")
          .map((param) => param.trim())
          .filter(
            (param) =>
              param &&
              !/^minptime=/i.test(param) &&
              !/^useinbandfec=/i.test(param) &&
              !/^usedtx=/i.test(param) &&
              !/^maxaveragebitrate=/i.test(param),
          );
        output.push(
          `a=fmtp:${match[1]} ${[...params, "minptime=10", "useinbandfec=1", "usedtx=1", "maxaveragebitrate=24000"].join(";")}`,
        );
        continue;
      }
    }
    if (
      !inVideoSection &&
      line.startsWith("a=rtpmap:") &&
      opusPayloads.has((/^a=rtpmap:(\d+)\s+/.exec(line) ?? [])[1] ?? "")
    ) {
      const payload = (/^a=rtpmap:(\d+)\s+/.exec(line) ?? [])[1];
      output.push(line);
      if (!opusFmtpPayloads.has(payload)) {
        output.push(`a=fmtp:${payload} minptime=10;useinbandfec=1;usedtx=1;maxaveragebitrate=24000`);
      }
      continue;
    }
    output.push(line);
  }
  return output.join("\r\n");
}

export async function prioritizeCallAudioSender(
  sender: RTCRtpSender,
  _lowBandwidth = false,
): Promise<void> {
  if (sender.track?.kind !== "audio") return;
  const current = sender.getParameters();
  const encodings = current.encodings?.length ? current.encodings : [{}];
  const tuned = encodings.map((encoding) => {
    const { maxBitrate: _previousMaxBitrate, ...rest } = encoding;
    return {
      ...rest,
      maxBitrate: 24_000,
      priority: "high",
      networkPriority: "high",
    } as TunedEncoding;
  });
  try {
    current.encodings = tuned;
    await sender.setParameters(current);
  } catch {
    const fallback = sender.getParameters();
    fallback.encodings = tuned.map(({ networkPriority: _networkPriority, ...encoding }) => encoding);
    try {
      await sender.setParameters(fallback);
    } catch {
      // Negotiated defaults remain usable when sender parameters are read-only.
    }
  }
}

export async function setCallVideoTransmissionPaused(
  sender: RTCRtpSender,
  paused: boolean,
): Promise<void> {
  if (sender.track?.kind !== "video") return;
  try {
    const parameters = sender.getParameters();
    const encodings = parameters.encodings?.length ? parameters.encodings : [{}];
    parameters.encodings = encodings.map((encoding) => ({
      ...encoding,
      active: !paused,
    }));
    await sender.setParameters(parameters);
  } catch {
    // Older engines may not expose encoding.active; keep audio untouched.
  }
}