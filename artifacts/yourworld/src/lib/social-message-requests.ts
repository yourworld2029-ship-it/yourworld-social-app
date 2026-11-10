import { supabase } from "@/integrations/supabase/client";

export type SocialMessagePermission = "everyone" | "followers" | "following";
export type SocialMessageRoute = "direct" | "request" | "reject";

export function resolveSocialMessageRoute(input: {
  permission: SocialMessagePermission;
  privateAccount: boolean;
  senderFollowsRecipient: boolean;
  recipientFollowsSender: boolean;
  existingConversation: boolean;
}): SocialMessageRoute {
  if (input.existingConversation) return "direct";
  if (input.privateAccount || input.permission === "followers") {
    return input.senderFollowsRecipient ? "direct" : "request";
  }
  if (input.permission === "following") {
    return input.recipientFollowsSender ? "direct" : "reject";
  }
  return "direct";
}

export type SocialMessageRequest = {
  conversation_id: string;
  requester_id: string;
  recipient_id: string;
  status: "pending" | "accepted" | "declined";
  created_at: string;
  updated_at: string;
  accepted_at: string | null;
};

export async function loadSocialMessageRequest(conversationId: string) {
  const { data, error } = await supabase
    .from("social_message_requests" as never)
    .select("conversation_id,requester_id,recipient_id,status,created_at,updated_at,accepted_at" as never)
    .eq("conversation_id" as never, conversationId as never)
    .maybeSingle();
  return {
    data: data as unknown as SocialMessageRequest | null,
    error,
  };
}

export async function acceptSocialMessageRequest(conversationId: string) {
  const { data, error } = await supabase.rpc(
    "accept_social_message_request" as never,
    { p_conversation_id: conversationId } as never,
  );
  return { completed: data === true, error };
}

export async function declineSocialMessageRequest(conversationId: string) {
  const { data, error } = await supabase.rpc(
    "decline_social_message_request" as never,
    { p_conversation_id: conversationId } as never,
  );
  return { completed: data === true, error };
}
