"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { MessageSquare, RefreshCw, User } from "lucide-react";
import {
  ConversationList,
  type ConversationWithContactTags,
} from "@/components/inbox/conversation-list";
import { MessageThread } from "@/components/inbox/message-thread";
import { ContactPanel } from "@/components/inbox/contact-panel";
import { AiBroadcastModal } from "@/components/inbox/ai-broadcast-modal";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import type { Database } from "@/lib/types/database";

export type InboxConversation = ConversationWithContactTags;
type TagRow = Database["public"]["Tables"]["tags"]["Row"];
type Message = Database["public"]["Tables"]["messages"]["Row"];

export function InboxView({
  conversations: initialConversations,
  tags: initialTags = [],
  workspaceId,
}: {
  conversations: InboxConversation[];
  tags?: TagRow[];
  workspaceId: string;
}) {
  const router = useRouter();
  const [conversations, setConversations] =
    useState<InboxConversation[]>(initialConversations);
  const [workspaceTags, setWorkspaceTags] = useState<TagRow[]>(initialTags);
  const [selected, setSelected] = useState<InboxConversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [showContactPanel, setShowContactPanel] = useState(true);
  const [showAiBroadcast, setShowAiBroadcast] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    setConversations(initialConversations);
  }, [initialConversations]);

  useEffect(() => {
    setWorkspaceTags(initialTags);
  }, [initialTags]);

  // Imports conversations that already exist in Zernio (e.g. from before the
  // webhook was registered), then refreshes the server-rendered list.
  async function handleSyncConversations() {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch("/api/v1/channels/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok || data.error) {
        setSyncError(data.error || "Sync failed");
        return;
      }
      router.refresh();
    } catch {
      setSyncError("Failed to sync. Check your connection.");
    } finally {
      setSyncing(false);
    }
  }

  const handleSelect = useCallback((c: InboxConversation) => {
    setSelected(c);
  }, []);

  const handleTagsUpdated = useCallback(
    (contactId: string, updatedTags: TagRow[]) => {
      // Update conversations state so badges & tag filter update immediately
      setConversations((prev) =>
        prev.map((conv) => {
          if (conv.contact_id !== contactId || !conv.contacts) return conv;
          return {
            ...conv,
            contacts: {
              ...conv.contacts,
              contact_tags: updatedTags.map((t) => ({
                tag_id: t.id,
                tags: t,
              })),
            },
          };
        })
      );

      // Add any newly created tags to workspaceTags
      setWorkspaceTags((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const newOnes = updatedTags.filter((t) => !existingIds.has(t.id));
        if (newOnes.length === 0) return prev;
        return [...prev, ...newOnes].sort((a, b) => a.name.localeCompare(b.name));
      });
    },
    []
  );

  // Load messages when a conversation is selected
  useEffect(() => {
    if (!selected) {
      setMessages([]);
      return;
    }

    async function loadMessages() {
      setLoadingMessages(true);
      try {
        const res = await fetch(
          `/api/v1/messages?conversationId=${selected!.id}`
        );
        if (res.ok) {
          const data = await res.json();
          setMessages(data ?? []);
        } else {
          console.error("Failed to load messages:", res.status);
          setMessages([]);
        }
      } catch (err) {
        console.error("Failed to load messages:", err);
        setMessages([]);
      } finally {
        setLoadingMessages(false);
      }

      // Mark as read
      if (selected!.unread_count > 0) {
        const supabase = createClient();
        await supabase
          .from("conversations")
          .update({ unread_count: 0 })
          .eq("id", selected!.id);
      }
    }

    loadMessages();
  }, [selected?.id]);

  return (
    <div className="flex h-full">
      {/* Left panel: Conversation list */}
      <div className="w-80 flex-shrink-0">
        <ConversationList
          conversations={conversations}
          tags={workspaceTags}
          workspaceId={workspaceId}
          selectedId={selected?.id ?? null}
          onSelect={handleSelect}
          onOpenAiBroadcast={() => setShowAiBroadcast(true)}
        />
      </div>

      {/* Center panel: Message thread */}
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Toggle contact panel button */}
        {selected && !showContactPanel && (
          <div className="flex shrink-0 justify-end border-b border-border px-2 py-1">
            <button
              onClick={() => setShowContactPanel(true)}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              aria-label="Show contact info"
            >
              <User className="h-3.5 w-3.5" />
              Contact info
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1">
          {conversations.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <MessageSquare className="h-10 w-10 text-muted-foreground/40" />
              <p className="mt-3 text-sm font-medium text-muted-foreground">
                No conversations yet
              </p>
              <p className="mt-1 max-w-xs text-xs text-muted-foreground/70">
                If you already have conversations in Zernio, sync them to bring
                them into your inbox.
              </p>
              <button
                onClick={handleSyncConversations}
                disabled={syncing}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
              >
                <RefreshCw className={cn("h-4 w-4", syncing && "animate-spin")} />
                {syncing ? "Syncing..." : "Sync conversations"}
              </button>
              {syncError && (
                <p className="mt-2 text-xs text-destructive">{syncError}</p>
              )}
            </div>
          ) : loadingMessages && selected ? (
            <div className="flex h-full items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
            </div>
          ) : (
            <MessageThread
              conversation={selected}
              messages={messages}
            />
          )}
        </div>
      </div>

      {/* Right panel: Contact info */}
      {showContactPanel && selected?.contact_id && (
        <ContactPanel
          contactId={selected.contact_id}
          workspaceId={workspaceId}
          workspaceTags={workspaceTags}
          onTagsUpdated={handleTagsUpdated}
          onClose={() => setShowContactPanel(false)}
        />
      )}

      {/* AI Filter & Broadcast Modal */}
      <AiBroadcastModal
        open={showAiBroadcast}
        onClose={() => setShowAiBroadcast(false)}
        onTagsAdded={() => router.refresh()}
      />
    </div>
  );
}
