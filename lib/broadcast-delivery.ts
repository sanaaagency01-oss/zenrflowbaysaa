import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database";
import { createZernioClient } from "@/lib/zernio-client";
import { sendTelegramMessage } from "@/lib/telegram";

/**
 * Checks whether all recipients for a broadcast have finished (no pending/sending),
 * and if so transitions the broadcast status to 'completed'.
 */
export async function settleBroadcastIfDone(
  supabase: SupabaseClient<Database>,
  broadcastId: string
): Promise<void> {
  const { count } = await supabase
    .from("broadcast_recipients")
    .select("*", { count: "exact", head: true })
    .eq("broadcast_id", broadcastId)
    .in("status", ["pending", "sending"]);

  if (count === 0) {
    await supabase
      .from("broadcasts")
      .update({ status: "completed" })
      .eq("id", broadcastId)
      .eq("status", "sending");
  }
}

async function markRecipientFailed(
  supabase: SupabaseClient<Database>,
  broadcastId: string,
  recipientId: string,
  errorMessage: string
) {
  await supabase
    .from("broadcast_recipients")
    .update({
      status: "failed",
      error_message: errorMessage,
    })
    .eq("id", recipientId);

  await supabase.rpc("increment_broadcast_failed", {
    b_id: broadcastId,
  });
}

/**
 * Delivers a single broadcast recipient message and updates broadcast counters.
 */
export async function deliverBroadcastRecipient(
  supabase: SupabaseClient<Database>,
  broadcastId: string,
  recipientId: string
): Promise<"sent" | "failed" | "skipped"> {
  const { data: recipient, error: recipientError } = await supabase
    .from("broadcast_recipients")
    .select("*, contacts(*), channels(*), broadcasts(*)")
    .eq("id", recipientId)
    .single();

  if (!recipient) {
    if (recipientError && recipientError.code !== "PGRST116") {
      throw new Error(
        `broadcast recipient ${recipientId} could not be loaded: ${recipientError.message}`
      );
    }
    return "skipped";
  }

  if (recipient.status !== "pending") {
    return "skipped";
  }

  const broadcast = recipient.broadcasts as {
    workspace_id: string;
    message_content: { text?: string };
  } | null;
  if (!broadcast) return "skipped";

  const channel = recipient.channels as {
    late_account_id: string;
    platform: string;
    webhook_secret: string | null;
  } | null;

  // CAS to 'sending' before external API call
  const { data: sendClaim, error: sendClaimError } = await supabase
    .from("broadcast_recipients")
    .update({ status: "sending" })
    .eq("id", recipientId)
    .eq("status", "pending")
    .select();

  if (sendClaimError) {
    throw new Error(
      `failed to claim broadcast recipient ${recipientId}: ${sendClaimError.message}`
    );
  }
  if (!sendClaim || sendClaim.length === 0) return "skipped";

  if (!channel) {
    await markRecipientFailed(supabase, broadcastId, recipientId, "Channel not found");
    await settleBroadcastIfDone(supabase, broadcastId);
    return "failed";
  }

  const { data: conv } = await supabase
    .from("conversations")
    .select("late_conversation_id")
    .eq("contact_id", recipient.contact_id)
    .eq("channel_id", recipient.channel_id)
    .single();

  if (!conv?.late_conversation_id) {
    await markRecipientFailed(
      supabase,
      broadcastId,
      recipientId,
      "No active conversation ID for this contact"
    );
    await settleBroadcastIfDone(supabase, broadcastId);
    return "failed";
  }

  const messageText = broadcast.message_content?.text || "";

  try {
    if (
      channel.platform === "telegram" ||
      conv.late_conversation_id.startsWith("telegram:")
    ) {
      if (!channel.webhook_secret) {
        throw new Error("Telegram bot token not configured");
      }
      const chatId = conv.late_conversation_id.replace("telegram:", "");
      await sendTelegramMessage(channel.webhook_secret, chatId, messageText);
    } else {
      const { data: workspace } = await supabase
        .from("workspaces")
        .select("late_api_key_encrypted")
        .eq("id", broadcast.workspace_id)
        .single();

      if (!workspace?.late_api_key_encrypted) {
        throw new Error("Zernio API key not configured");
      }

      const zernio = createZernioClient(workspace.late_api_key_encrypted);
      await zernio.messages.sendInboxMessage({
        path: { conversationId: conv.late_conversation_id },
        body: {
          accountId: channel.late_account_id,
          message: messageText,
        },
      });
    }

    await supabase
      .from("broadcast_recipients")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", recipientId);

    await supabase.rpc("increment_broadcast_sent", {
      b_id: broadcastId,
    });

    await settleBroadcastIfDone(supabase, broadcastId);
    return "sent";
  } catch (err) {
    await markRecipientFailed(
      supabase,
      broadcastId,
      recipientId,
      err instanceof Error ? err.message : String(err)
    );
    await settleBroadcastIfDone(supabase, broadcastId);
    return "failed";
  }
}

/**
 * Immediately processes a broadcast's recipients in the background (e.g. via Next.js `after()`),
 * marking their scheduled_jobs as completed so they are not re-processed by cron.
 */
export async function processBroadcastNow(
  supabase: SupabaseClient<Database>,
  broadcastId: string,
  recipientIds: string[]
): Promise<void> {
  for (let i = 0; i < recipientIds.length; i++) {
    const recipientId = recipientIds[i];
    try {
      await deliverBroadcastRecipient(supabase, broadcastId, recipientId);
      await supabase
        .from("scheduled_jobs")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
        })
        .eq("type", "send_broadcast")
        .contains("payload", { broadcastId, recipientId })
        .in("status", ["pending", "processing"]);
    } catch (err) {
      console.error(
        `[broadcast-delivery] failed for broadcast ${broadcastId} recipient ${recipientId}:`,
        err
      );
    }

    if (i < recipientIds.length - 1) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  await settleBroadcastIfDone(supabase, broadcastId);
}
