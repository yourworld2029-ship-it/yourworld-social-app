import {
  getIncomingSharedFile,
  type IncomingSharedContent,
  type IncomingSharedMedia,
} from "@/lib/android-share-intent";
import { compressImageBlob } from "@/lib/image-compress";
import {
  compressNativeVideoBlob,
  supportsNativeVideoOptimization,
} from "@/lib/native-video-optimization";
import {
  CHAT_VIDEO_AUDIO_BITRATE,
  compressVideoBlobToBudget,
  getChatVideoOptimizationProfile,
} from "@/lib/video-compression";
import {
  getCompactVideoInputSizeError,
  MAX_CHAT_VIDEO_INPUT_BYTES,
} from "@/lib/video-upload-limits";
import { STORAGE_BUCKETS, uploadWithProgress } from "@/lib/storage-upload";
import { supabase } from "@/integrations/supabase/client";

type SendPayload = {
  content: string;
  media_url?: string | null;
  metadata?: Record<string, unknown> | null;
};

type SendMessage = (payload: SendPayload) => Promise<{ error?: string | null }>;

const VIDEO_BUDGET = {
  targetTier: "1080p" as const,
  maxBytes: MAX_CHAT_VIDEO_INPUT_BYTES,
  maxVideoBitrate: 2_500_000,
  audioBitrate: CHAT_VIDEO_AUDIO_BITRATE,
  minVideoBitrate: 300_000,
  requireMaxBytes: true,
  ensureFastStart: true,
};

const VIDEO_FORMATS: Record<string, { mimeType: string; extension: string }> = {
  mp4: { mimeType: "video/mp4", extension: "mp4" },
  mov: { mimeType: "video/quicktime", extension: "mov" },
  m4v: { mimeType: "video/x-m4v", extension: "m4v" },
  webm: { mimeType: "video/webm", extension: "webm" },
  "3gp": { mimeType: "video/3gpp", extension: "3gp" },
  mkv: { mimeType: "video/x-matroska", extension: "mkv" },
};

function extensionForMedia(media: IncomingSharedMedia, mimeType: string) {
  const fileExtension = media.fileName.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (fileExtension && VIDEO_FORMATS[fileExtension]) return VIDEO_FORMATS[fileExtension]!;
  if (mimeType.toLowerCase().includes("webp")) return { mimeType, extension: "webp" };
  if (mimeType.toLowerCase().includes("jpeg")) return { mimeType: "image/jpeg", extension: "jpg" };
  if (mimeType.toLowerCase().includes("png")) return { mimeType: "image/png", extension: "png" };
  const typeExtension = mimeType.split("/")[1]?.split(";")[0]?.replace(/[^a-z0-9]/gi, "");
  return { mimeType, extension: typeExtension || "bin" };
}

async function uploadSharedMedia(
  file: File,
  media: IncomingSharedMedia,
  userId: string,
  threadId: string,
  content: string,
) {
  const inputType = file.type || media.mimeType || "application/octet-stream";
  let uploadBlob: Blob = file;
  let contentType = inputType;

  if (inputType.startsWith("image/")) {
    uploadBlob = await compressImageBlob(file, {
      maxDim: 1080,
      quality: 0.8,
      maxBytes: 500_000,
    });
    contentType = uploadBlob.type || inputType;
  } else if (inputType.startsWith("video/")) {
    const inputSizeError = getCompactVideoInputSizeError("chat", file.size);
    if (inputSizeError) throw new Error(inputSizeError);
    const profile = await getChatVideoOptimizationProfile(file);
    if (profile.alreadyOptimized) {
      uploadBlob = file;
      contentType = inputType;
    } else {
      const videoBudget = {
        ...VIDEO_BUDGET,
        maxVideoBitrate: profile.maxVideoBitrate,
      };
      try {
        uploadBlob = supportsNativeVideoOptimization()
          ? await compressNativeVideoBlob(file, "chat")
          : await compressVideoBlobToBudget(file, videoBudget);
      } catch (error) {
        if (!supportsNativeVideoOptimization()) throw error;
        console.warn(
          "[external-share] native chat-video optimization failed; sending the original within the 100 MB limit.",
          error,
        );
        // Avoid a second, software-only transcode on Android. The selected
        // source has already passed the 100 MB cap, and preserves its quality.
        uploadBlob = file;
      }
    }
    if (uploadBlob.size > MAX_CHAT_VIDEO_INPUT_BYTES) {
      throw new Error("Chat video must be 100 MB or smaller.");
    }
    contentType = uploadBlob.type.startsWith("video/")
      ? uploadBlob.type.split(";")[0]!
      : "video/mp4";
  } else {
    throw new Error("YourWorld Chat accepts shared images, videos, and text links.");
  }

  const resolved = extensionForMedia(media, contentType);
  const fileName = `${crypto.randomUUID()}.${resolved.extension}`;
  const path = `${userId}/${threadId}/shared-${fileName}`;
  const upload = await uploadWithProgress(
    STORAGE_BUCKETS.messages,
    path,
    uploadBlob,
    resolved.mimeType,
  );
  if (upload.error || !upload.url) {
    throw new Error(upload.error ?? "Could not upload the shared media.");
  }

  return {
    content,
    media_url: upload.url,
    metadata: {
      media_bucket: STORAGE_BUCKETS.messages,
      media_path: path,
      media_type: resolved.mimeType,
    },
  };
}

async function sendMessage(send: SendMessage, payload: SendPayload) {
  const result = await send(payload);
  if (result.error) throw new Error(result.error);
}

export async function sendIncomingShareToChat(
  share: IncomingSharedContent,
  userId: string,
  threadId: string,
  send: SendMessage,
) {
  const text = share.text.trim();
  if (!share.media.length) {
    if (!text) throw new Error("This shared item has no text or media to send.");
    await sendMessage(send, { content: text });
    return;
  }

  for (let index = 0; index < share.media.length; index++) {
    const media = share.media[index]!;
    const file = await getIncomingSharedFile(share.id, media);
    const payload = await uploadSharedMedia(
      file,
      media,
      userId,
      threadId,
      index === 0 ? text : "",
    );
    try {
      await sendMessage(send, payload);
    } catch (error) {
      await supabase.storage.from(STORAGE_BUCKETS.messages)
        .remove([String(payload.metadata?.media_path ?? "")])
        .catch(() => undefined);
      throw error;
    }
  }
}
