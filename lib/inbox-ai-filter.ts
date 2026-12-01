import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database";
import { createGateway, generateText } from "ai";

export interface MatchedInboxContact {
  contactId: string;
  conversationId: string;
  displayName: string;
  avatarUrl: string | null;
  platform: string;
  channelId: string;
  reason: string;
  lastInteractionAt: string | null;
  within24h: boolean;
}

export interface InboxAiFilterResult {
  mode: "ai" | "keyword";
  query: string;
  totalScanned: number;
  matches: MatchedInboxContact[];
}

export interface ConversationSnippet {
  contactId: string;
  conversationId: string;
  displayName: string;
  avatarUrl: string | null;
  platform: string;
  channelId: string;
  lastInteractionAt: string | null;
  within24h: boolean;
  tags: string[];
  texts: string[];
}

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function isWithin24hWindow(
  platform: string,
  lastTimestamp: string | null | undefined
): boolean {
  if (platform === "telegram") return true;
  if (!lastTimestamp) return false;
  const ms = new Date(lastTimestamp).getTime();
  if (Number.isNaN(ms)) return false;
  return Date.now() - ms <= TWENTY_FOUR_HOURS_MS;
}

const STOP_WORDS = new Set([
  // Mongolian common conversational/query filler words
  "сонирхож",
  "сонирхсон",
  "байсан",
  "хүмүүс",
  "хүмүүст",
  "хүмүүсдээ",
  "хүнд",
  "хүн",
  "асууж",
  "асуусан",
  "авах",
  "авсан",
  "гэж",
  "талаар",
  "тухай",
  "бүх",
  "нар",
  "нарт",
  "дээр",
  "байна",
  "байгаа",
  "юм",
  "уу",
  "үү",
  "бол",
  "нь",
  "гэх",
  "мэт",
  "ирлээ",
  "шүү",
  "шүүлгээд",
  "олж",
  "өг",
  // English common query filler words
  "people",
  "who",
  "were",
  "interested",
  "in",
  "about",
  "asking",
  "asked",
  "for",
  "the",
  "and",
  "or",
  "with",
  "from",
  "customers",
  "contacts",
  "users",
]);

/**
 * Extracts meaningful search keywords/phrases from a natural language query.
 */
export function extractSearchTerms(query: string): string[] {
  const cleaned = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .trim();

  if (!cleaned) return [];

  const tokens = cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  if (tokens.length === 0) {
    // Fallback to any non-empty token if all were stripped
    return cleaned.split(/\s+/).filter((t) => t.length >= 2);
  }

  return Array.from(new Set(tokens));
}

/**
 * Deterministic keyword/phrase matcher across conversation messages, previews,
 * comments, and tags. Used both as a fallback when no AI key is configured and
 * as a pre-filter/rescue when AI is unavailable.
 */
export function matchSnippetsByKeywords(
  snippets: ConversationSnippet[],
  query: string
): MatchedInboxContact[] {
  const terms = extractSearchTerms(query);
  if (terms.length === 0) return [];

  const matches: MatchedInboxContact[] = [];

  for (const item of snippets) {
    let matchedText: string | null = null;
    let matchedTerm: string | null = null;

    // Check tags first
    for (const tag of item.tags) {
      const lowerTag = tag.toLowerCase();
      const found = terms.find((t) => lowerTag.includes(t));
      if (found) {
        matchedTerm = found;
        matchedText = `Tag: ${tag}`;
        break;
      }
    }

    // Check message & comment texts
    if (!matchedText) {
      for (const txt of item.texts) {
        const lower = txt.toLowerCase();
        const found = terms.find((t) => lower.includes(t));
        if (found) {
          matchedTerm = found;
          const idx = lower.indexOf(found);
          const start = Math.max(0, idx - 30);
          const end = Math.min(txt.length, idx + found.length + 50);
          const slice = txt.slice(start, end).trim();
          matchedText = `${start > 0 ? "..." : ""}${slice}${end < txt.length ? "..." : ""}`;
          break;
        }
      }
    }

    if (matchedText && matchedTerm) {
      matches.push({
        contactId: item.contactId,
        conversationId: item.conversationId,
        displayName: item.displayName,
        avatarUrl: item.avatarUrl,
        platform: item.platform,
        channelId: item.channelId,
        reason: matchedText,
        lastInteractionAt: item.lastInteractionAt,
        within24h: item.within24h,
      });
    }
  }

  return matches;
}

/**
 * Evaluates a batch of conversation snippets using an LLM via Vercel AI Gateway.
 */
async function evaluateBatchWithAi(
  batch: ConversationSnippet[],
  query: string,
  apiKey: string
): Promise<Map<string, string>> {
  const gw = createGateway({ apiKey });

  const compactItems = batch.map((item) => ({
    contactId: item.contactId,
    name: item.displayName,
    tags: item.tags,
    snippets: item.texts.slice(0, 8).map((t) => t.slice(0, 220)),
  }));

  const { text } = await generateText({
    model: gw("openai/gpt-4o-mini"),
    temperature: 0.1,
    maxOutputTokens: 1500,
    system: `You are a CRM audience filter assistant.
Given a user's filter criteria (often in Mongolian or English) and a list of customer conversations with message snippets and tags, identify which customers match the criteria.
Return ONLY a valid JSON array of objects with shape: [{"contactId": "...", "reason": "short Mongolian explanation quoting or summarizing why they matched"}].
Be accurate: include customers who expressed interest, asked questions, commented, or had relevant tags matching the query. Do not include unrelated customers.
If none match, return [].`,
    prompt: `Filter criteria: "${query}"\n\nConversations:\n${JSON.stringify(compactItems)}`,
  });

  const jsonMatch = text.match(/\[[\s\S]*\]/);
  if (!jsonMatch) return new Map();

  const parsed = JSON.parse(jsonMatch[0]) as Array<{
    contactId?: string;
    reason?: string;
  }>;

  const result = new Map<string, string>();
  for (const row of parsed) {
    if (row.contactId && typeof row.reason === "string") {
      result.set(row.contactId, row.reason.trim() || "AI шүүлтэд таарсан");
    }
  }
  return result;
}

/**
 * Loads workspace conversations + recent messages + comments + tags and filters
 * them using AI (or keyword fallback if AI key is not configured).
 */
export async function filterConversationsWithAi(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  query: string,
  options?: { channelId?: string }
): Promise<InboxAiFilterResult> {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    return { mode: "keyword", query: cleanQuery, totalScanned: 0, matches: [] };
  }

  // 1. Load workspace AI key
  const { data: workspace } = await supabase
    .from("workspaces")
    .select("ai_api_key")
    .eq("id", workspaceId)
    .single();

  const aiKey = workspace?.ai_api_key || process.env.AI_GATEWAY_API_KEY || "";

  // 2. Load conversations with contacts & tags (paginated up to 2000)
  const conversations: Array<{
    id: string;
    contact_id: string;
    channel_id: string;
    platform: string;
    last_message_preview: string | null;
    last_message_at: string | null;
    contacts: {
      id: string;
      display_name: string | null;
      avatar_url: string | null;
      is_subscribed: boolean;
      contact_tags: Array<{ tags: { name: string } | null }>;
    } | null;
  }> = [];

  for (let offset = 0; offset < 2000; offset += 500) {
    let convQuery = supabase
      .from("conversations")
      .select(
        "id, contact_id, channel_id, platform, last_message_preview, last_message_at, contacts(id, display_name, avatar_url, is_subscribed, contact_tags(tags(name)))"
      )
      .eq("workspace_id", workspaceId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .range(offset, offset + 499);

    if (options?.channelId) {
      convQuery = convQuery.eq("channel_id", options.channelId);
    }

    const { data } = await convQuery;
    if (!data || data.length === 0) break;
    conversations.push(...(data as unknown as typeof conversations));
    if (data.length < 500) break;
  }

  if (conversations.length === 0) {
    return {
      mode: aiKey ? "ai" : "keyword",
      query: cleanQuery,
      totalScanned: 0,
      matches: [],
    };
  }

  // 3. Fetch recent messages for these conversations
  const convIds = conversations.map((c) => c.id);
  const messagesByConv = new Map<string, string[]>();
  const lastInboundByConv = new Map<string, string>();

  for (let i = 0; i < convIds.length; i += 200) {
    const chunk = convIds.slice(i, i + 200);
    const { data: msgs } = await supabase
      .from("messages")
      .select("conversation_id, text, direction, created_at")
      .in("conversation_id", chunk)
      .order("created_at", { ascending: false })
      .limit(2000);

    for (const m of msgs ?? []) {
      if (m.direction === "inbound" && !lastInboundByConv.has(m.conversation_id)) {
        lastInboundByConv.set(m.conversation_id, m.created_at);
      }
      if (!m.text) continue;
      const list = messagesByConv.get(m.conversation_id) ?? [];
      if (list.length < 10) {
        list.push(`${m.direction === "inbound" ? "Хэрэглэгч" : "Админ"}: ${m.text}`);
        messagesByConv.set(m.conversation_id, list);
      }
    }
  }

  // 4. Build deduplicated snippets per subscribed contact
  const snippetByContact = new Map<string, ConversationSnippet>();

  for (const conv of conversations) {
    const contact = conv.contacts;
    if (!contact || contact.is_subscribed === false) continue;

    const existing = snippetByContact.get(contact.id);
    const convMsgs = messagesByConv.get(conv.id) ?? [];
    const texts = [...convMsgs];
    if (conv.last_message_preview && !texts.some((t) => t.includes(conv.last_message_preview!))) {
      texts.push(conv.last_message_preview);
    }

    const tags = (contact.contact_tags ?? [])
      .map((ct) => ct.tags?.name)
      .filter((n): n is string => Boolean(n));

    const lastInboundOrMsg =
      lastInboundByConv.get(conv.id) ?? conv.last_message_at;
    const within24h = isWithin24hWindow(conv.platform, lastInboundOrMsg);

    if (!existing) {
      snippetByContact.set(contact.id, {
        contactId: contact.id,
        conversationId: conv.id,
        displayName: contact.display_name || "Unknown",
        avatarUrl: contact.avatar_url,
        platform: conv.platform,
        channelId: conv.channel_id,
        lastInteractionAt: conv.last_message_at,
        within24h,
        tags,
        texts,
      });
    } else {
      existing.texts.push(...texts);
      if (within24h) existing.within24h = true;
    }
  }

  const snippets = Array.from(snippetByContact.values());

  // 5. Run AI evaluation if key is configured; fall back to keyword match on failure
  if (aiKey) {
    try {
      const matchedReasons = new Map<string, string>();
      const BATCH_SIZE = 35;

      for (let i = 0; i < snippets.length; i += BATCH_SIZE) {
        const batch = snippets.slice(i, i + BATCH_SIZE);
        const batchMap = await evaluateBatchWithAi(batch, cleanQuery, aiKey);
        for (const [k, v] of batchMap.entries()) {
          matchedReasons.set(k, v);
        }
      }

      const aiMatches: MatchedInboxContact[] = [];
      for (const s of snippets) {
        const reason = matchedReasons.get(s.contactId);
        if (reason) {
          aiMatches.push({
            contactId: s.contactId,
            conversationId: s.conversationId,
            displayName: s.displayName,
            avatarUrl: s.avatarUrl,
            platform: s.platform,
            channelId: s.channelId,
            reason,
            lastInteractionAt: s.lastInteractionAt,
            within24h: s.within24h,
          });
        }
      }

      return {
        mode: "ai",
        query: cleanQuery,
        totalScanned: snippets.length,
        matches: aiMatches,
      };
    } catch (err) {
      console.warn("[inbox-ai-filter] AI evaluation failed, falling back to keyword match:", err);
    }
  }

  const keywordMatches = matchSnippetsByKeywords(snippets, cleanQuery);
  return {
    mode: "keyword",
    query: cleanQuery,
    totalScanned: snippets.length,
    matches: keywordMatches,
  };
}
