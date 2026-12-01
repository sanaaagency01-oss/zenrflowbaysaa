import { getWorkspace } from "@/lib/workspace";
import { InboxView, type InboxConversation } from "./inbox-view";

export default async function InboxPage() {
  const { workspace, supabase } = await getWorkspace();

  const conversations: InboxConversation[] = [];
  const PAGE_SIZE = 1000;

  for (let offset = 0; offset < 10000; offset += PAGE_SIZE) {
    const { data } = await supabase
      .from("conversations")
      .select("*, contacts(*, contact_tags(tag_id, tags(*)))")
      .eq("workspace_id", workspace.id)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .range(offset, offset + PAGE_SIZE - 1);

    if (!data || data.length === 0) break;
    conversations.push(...(data as unknown as InboxConversation[]));
    if (data.length < PAGE_SIZE) break;
  }

  const { data: tags } = await supabase
    .from("tags")
    .select("*")
    .eq("workspace_id", workspace.id)
    .order("name");

  return (
    <InboxView
      conversations={conversations}
      tags={tags ?? []}
      workspaceId={workspace.id}
    />
  );
}
