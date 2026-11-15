import { supabase } from "@/integrations/supabase/client";

const TOPIC = "media-interactions";
const EVENT = "media_interaction_changed";
const MAX_SIGNAL_RATE_MS = 400;
const CHANNEL_CLEANUP_DELAY_MS = 5_000;

type InteractionChannel = ReturnType<typeof supabase.channel>;
type InteractionListener = () => void;

const listeners = new Set<InteractionListener>();
let channel: InteractionChannel | null = null;
let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
let lastSignalAt = 0;

function handleInteractionBroadcast(message: { payload?: unknown }) {
  if (
    typeof message.payload !== "object" ||
    message.payload === null ||
    !("kind" in message.payload) ||
    message.payload.kind !== "media-interaction"
  ) {
    return;
  }

  const now = Date.now();
  if (now - lastSignalAt < MAX_SIGNAL_RATE_MS) return;
  lastSignalAt = now;

  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.warn("Could not refresh media interaction state:", error);
    }
  }
}

function ensureChannel() {
  if (channel) return;

  channel = supabase
    .channel(TOPIC)
    .on("broadcast", { event: EVENT }, handleInteractionBroadcast)
    .subscribe();
}

export function subscribeToMediaInteractionChanges(listener: InteractionListener) {
  if (cleanupTimer) {
    clearTimeout(cleanupTimer);
    cleanupTimer = null;
  }

  listeners.add(listener);
  ensureChannel();

  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    listeners.delete(listener);
    if (listeners.size || !channel || cleanupTimer) return;

    const channelToRemove = channel;
    cleanupTimer = setTimeout(() => {
      cleanupTimer = null;
      if (listeners.size || channel !== channelToRemove) return;
      channel = null;
      void supabase.removeChannel(channelToRemove);
    }, CHANNEL_CLEANUP_DELAY_MS);
  };
}
