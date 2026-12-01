"use client";

import { useState } from "react";
import Link from "next/link";
import {
  X,
  Sparkles,
  Send,
  Clock,
  CheckCircle2,
  Loader2,
  Tag,
  Users,
  AlertCircle,
} from "lucide-react";
import { PlatformIcon } from "@/components/platform-icon";
import { cn } from "@/lib/utils";
import type { MatchedInboxContact } from "@/lib/inbox-ai-filter";
import type { Platform } from "@/lib/types/database";

const QUICK_PROMPTS = [
  "gel сонирхож байсан хүмүүс",
  "deep shoot сонирхож байсан хүмүүс",
  "үнэ асуусан хүмүүс",
  "хүргэлт асуусан хүмүүс",
];

export function AiBroadcastModal({
  open,
  onClose,
  onTagsAdded,
}: {
  open: boolean;
  onClose: () => void;
  onTagsAdded?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchedInboxContact[] | null>(null);
  const [filterMode, setFilterMode] = useState<"ai" | "keyword" | null>(null);
  const [totalScanned, setTotalScanned] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Quick tag state
  const [bulkTagName, setBulkTagName] = useState("");
  const [tagging, setTagging] = useState(false);
  const [tagSuccess, setTagSuccess] = useState<string | null>(null);

  // Broadcast form state
  const [broadcastName, setBroadcastName] = useState("");
  const [messageText, setMessageText] = useState("");
  const [sendMode, setSendMode] = useState<"now" | "schedule">("now");
  const [scheduledFor, setScheduledFor] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentResult, setSentResult] = useState<{
    broadcastId: string;
    totalRecipients: number;
    scheduled?: boolean;
  } | null>(null);

  if (!open) return null;

  async function handleFilter(customQuery?: string) {
    const q = (customQuery ?? query).trim();
    if (!q) return;

    if (customQuery) setQuery(customQuery);
    setFiltering(true);
    setFilterError(null);
    setSentResult(null);
    setTagSuccess(null);

    try {
      const res = await fetch("/api/v1/inbox/ai-filter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFilterError(data.error || "Шүүлт хийхэд алдаа гарлаа");
        return;
      }

      const found = (data.matches ?? []) as MatchedInboxContact[];
      setMatches(found);
      setFilterMode(data.mode ?? "keyword");
      setTotalScanned(data.totalScanned ?? 0);
      setSelectedIds(new Set(found.map((m) => m.contactId)));

      if (!broadcastName) {
        setBroadcastName(`AI Broadcast: ${q.slice(0, 40)}`);
      }
    } catch {
      setFilterError("Сервертэй холбогдож чадсангүй");
    } finally {
      setFiltering(false);
    }
  }

  function toggleContact(contactId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(contactId)) next.delete(contactId);
      else next.add(contactId);
      return next;
    });
  }

  function toggleAll() {
    if (!matches) return;
    if (selectedIds.size === matches.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(matches.map((m) => m.contactId)));
    }
  }

  function selectOnly24h() {
    if (!matches) return;
    setSelectedIds(
      new Set(matches.filter((m) => m.within24h).map((m) => m.contactId))
    );
  }

  const active24hCount = matches
    ? matches.filter((m) => m.within24h).length
    : 0;

  async function handleBulkTag() {
    const cleanTag = bulkTagName.trim();
    if (!cleanTag || selectedIds.size === 0) return;
    setTagging(true);
    setTagSuccess(null);
    try {
      const ids = Array.from(selectedIds);
      await Promise.all(
        ids.map((id) =>
          fetch(`/api/v1/contacts/${id}/tags`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tagName: cleanTag }),
          })
        )
      );
      setTagSuccess(`${ids.length} харилцагчид "${cleanTag}" tag өглөө`);
      setBulkTagName("");
      onTagsAdded?.();
    } finally {
      setTagging(false);
    }
  }

  async function handleSendBroadcast(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.size === 0 || !messageText.trim()) return;
    if (sendMode === "schedule" && !scheduledFor) {
      setSendError("Илгээх огноо, цагаа сонгоно уу");
      return;
    }

    setSending(true);
    setSendError(null);

    try {
      // 1. Create broadcast with explicit contactIds in segment_filter
      const createRes = await fetch("/api/v1/broadcasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: broadcastName.trim() || `AI Broadcast: ${query.trim().slice(0, 30)}`,
          messageContent: { text: messageText.trim() },
          segmentFilter: {
            combinator: "and",
            groups: [],
            contactIds: Array.from(selectedIds),
          },
        }),
      });

      const created = await createRes.json();
      if (!createRes.ok || !created?.id) {
        setSendError(created?.error || "Broadcast үүсгэхэд алдаа гарлаа");
        return;
      }

      if (sendMode === "now") {
        const sendRes = await fetch(`/api/v1/broadcasts/${created.id}/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messageContent: { text: messageText.trim() } }),
        });
        const sendData = await sendRes.json();
        if (!sendRes.ok) {
          setSendError(sendData.error || "Broadcast илгээхэд алдаа гарлаа");
          return;
        }
        setSentResult({
          broadcastId: created.id,
          totalRecipients: sendData.totalRecipients ?? selectedIds.size,
          scheduled: false,
        });
      } else {
        const isoDate = new Date(scheduledFor).toISOString();
        const schedRes = await fetch(`/api/v1/broadcasts/${created.id}/schedule`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scheduledFor: isoDate }),
        });
        const schedData = await schedRes.json();
        if (!schedRes.ok) {
          setSendError(schedData.error || "Хуваарь товлоход алдаа гарлаа");
          return;
        }
        setSentResult({
          broadcastId: created.id,
          totalRecipients: selectedIds.size,
          scheduled: true,
        });
      }
    } catch {
      setSendError("Сервертэй холбогдож чадсангүй");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold">
                AI-аар шүүж Broadcast илгээх
              </h2>
              <p className="text-xs text-muted-foreground">
                Inbox харилцаанаас хүссэн бүтээгдэхүүн сонирхсон хүмүүсийг олж автомат мессеж илгээнэ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Step 1: AI Search */}
          <div className="space-y-2.5">
            <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              1. Ямар хүмүүсийг шүүх вэ?
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleFilter();
                  }
                }}
                placeholder="Жишээ нь: gel сонирхож байсан хүмүүс"
                className="flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <button
                type="button"
                disabled={filtering || !query.trim()}
                onClick={() => handleFilter()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {filtering ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {filtering ? "Шүүж байна..." : "AI-аар шүүх"}
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handleFilter(p)}
                  className="rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {p}
                </button>
              ))}
            </div>

            {filterError && (
              <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {filterError}
              </div>
            )}
          </div>

          {/* Step 2: Matched contacts */}
          {matches !== null && (
            <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-primary" />
                  <span className="text-sm font-medium">
                    Нийт {totalScanned} харилцагчаас {matches.length} хүн олдлоо
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    {filterMode === "ai" ? "AI шүүлт" : "Түлхүүр үгийн шүүлт"}
                  </span>
                </div>
                {matches.length > 0 && (
                  <div className="flex items-center gap-3">
                    {active24hCount > 0 && active24hCount < matches.length && (
                      <button
                        type="button"
                        onClick={selectOnly24h}
                        className="text-xs font-medium text-green-600 hover:underline"
                      >
                        Зөвхөн 24ц доторх ({active24hCount})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={toggleAll}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      {selectedIds.size === matches.length
                        ? "Бүгдийг болиулах"
                        : "Бүгдийг сонгох"}
                    </button>
                  </div>
                )}
              </div>

              {matches.length > 0 && active24hCount < matches.length && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Meta (Facebook / Instagram) нь зөвхөн сүүлийн 24 цагт мессеж бичсэн хүнд л DM илгээхийг зөвшөөрдөг. Олдсон {matches.length} хүнээс <strong>{active24hCount}</strong> нь 24ц дотор, <strong>{matches.length - active24hCount}</strong> нь 24ц хэтэрсэн байна.
                  </span>
                </div>
              )}

              {matches.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  Таны хайлтад тохирох харилцагч олдсонгүй. Өөр түлхүүр үгээр оролдоод үзээрэй.
                </p>
              ) : (
                <>
                  <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {matches.map((m) => (
                      <label
                        key={m.contactId}
                        className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-background p-2.5 hover:bg-accent/40"
                      >
                        <input
                          type="checkbox"
                          checked={selectedIds.has(m.contactId)}
                          onChange={() => toggleContact(m.contactId)}
                          className="mt-1 h-4 w-4 rounded border-input"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <PlatformIcon
                                platform={m.platform as Platform}
                                className="h-3.5 w-3.5 shrink-0"
                                size={14}
                              />
                              <span className="truncate text-sm font-medium">
                                {m.displayName}
                              </span>
                            </div>
                            <span
                              className={cn(
                                "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                                m.within24h
                                  ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                                  : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
                              )}
                            >
                              {m.platform === "telegram"
                                ? "Telegram"
                                : m.within24h
                                ? "24ц дотор"
                                : "24ц хэтэрсэн"}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                            {m.reason}
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>

                  {/* Quick bulk tag */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                    <Tag className="h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      value={bulkTagName}
                      onChange={(e) => setBulkTagName(e.target.value)}
                      placeholder="Сонгосон хүмүүст tag өгөх (жишээ: gel)..."
                      className="flex-1 rounded-md border border-input bg-background px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                    <button
                      type="button"
                      disabled={tagging || !bulkTagName.trim() || selectedIds.size === 0}
                      onClick={handleBulkTag}
                      className="rounded-md border border-border bg-background px-3 py-1 text-xs font-medium hover:bg-accent disabled:opacity-50"
                    >
                      {tagging ? "Нэмж байна..." : `Tag өгөх (${selectedIds.size})`}
                    </button>
                  </div>
                  {tagSuccess && (
                    <p className="text-xs text-green-600">{tagSuccess}</p>
                  )}
                </>
              )}
            </div>
          )}

          {/* Step 3: Create & Send Broadcast */}
          {matches !== null && matches.length > 0 && !sentResult && (
            <form onSubmit={handleSendBroadcast} className="space-y-3 border-t border-border pt-4">
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                2. Автомат мессеж / Broadcast үүсгэх ({selectedIds.size} хүн)
              </label>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Broadcast-ийн нэр
                </label>
                <input
                  type="text"
                  value={broadcastName}
                  onChange={(e) => setBroadcastName(e.target.value)}
                  placeholder="Жишээ нь: Gel ирлээ мэдэгдэл"
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Илгээх мессеж
                </label>
                <textarea
                  rows={3}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder="Сайн байна уу! Таны өмнө нь сонирхож байсан gel манайд шинээр ирлээ..."
                  className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSendMode("now")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium",
                    sendMode === "now"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-input text-muted-foreground hover:bg-accent"
                  )}
                >
                  <Send className="h-3.5 w-3.5" />
                  Одоо шууд илгээх
                </button>
                <button
                  type="button"
                  onClick={() => setSendMode("schedule")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium",
                    sendMode === "schedule"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-input text-muted-foreground hover:bg-accent"
                  )}
                >
                  <Clock className="h-3.5 w-3.5" />
                  Цаг товлож илгээх
                </button>

                {sendMode === "schedule" && (
                  <input
                    type="datetime-local"
                    value={scheduledFor}
                    onChange={(e) => setScheduledFor(e.target.value)}
                    className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                  />
                )}
              </div>

              {sendError && (
                <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {sendError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-input px-4 py-2 text-sm font-medium hover:bg-accent"
                >
                  Хаах
                </button>
                <button
                  type="submit"
                  disabled={sending || selectedIds.size === 0 || !messageText.trim()}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : sendMode === "now" ? (
                    <Send className="h-4 w-4" />
                  ) : (
                    <Clock className="h-4 w-4" />
                  )}
                  {sending
                    ? "Илгээж байна..."
                    : sendMode === "now"
                    ? `${selectedIds.size} хүнд илгээх`
                    : `${selectedIds.size} хүнд товлох`}
                </button>
              </div>
            </form>
          )}

          {/* Success banner */}
          {sentResult && (
            <div className="rounded-xl border border-green-500/30 bg-green-500/10 p-4 text-center space-y-2">
              <CheckCircle2 className="mx-auto h-8 w-8 text-green-600" />
              <p className="text-sm font-semibold text-foreground">
                {sentResult.scheduled
                  ? `${sentResult.totalRecipients} харилцагчид илгээхээр амжилттай товлогдлоо!`
                  : `${sentResult.totalRecipients} харилцагчид Broadcast илгээж эхэллээ!`}
              </p>
              <div className="flex justify-center gap-3 pt-1">
                <Link
                  href="/dashboard/broadcasts"
                  className="rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  Broadcasts хуудас руу очих
                </Link>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-border bg-background px-4 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  Хаах
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
