import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { filterConversationsWithAi } from "@/lib/inbox-ai-filter";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: membership } = await supabase
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", user.id)
    .limit(1)
    .single();

  if (!membership) {
    return NextResponse.json({ error: "No workspace" }, { status: 404 });
  }

  try {
    const body = await request.json();
    const query = typeof body.query === "string" ? body.query.trim() : "";
    const channelId =
      typeof body.channelId === "string" && body.channelId.trim()
        ? body.channelId.trim()
        : undefined;

    if (!query) {
      return NextResponse.json(
        { error: "Шүүлтийн утгаа оруулна уу" },
        { status: 400 }
      );
    }

    const serviceClient = await createServiceClient();
    const result = await filterConversationsWithAi(
      serviceClient,
      membership.workspace_id,
      query,
      { channelId }
    );

    return NextResponse.json(result);
  } catch (err) {
    console.error("[inbox/ai-filter] error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to filter conversations" },
      { status: 500 }
    );
  }
}
