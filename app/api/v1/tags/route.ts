import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: membership } = await supabase
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", user.id)
    .limit(1)
    .single();

  if (!membership) return NextResponse.json({ error: "No workspace" }, { status: 404 });

  const { data: tags, error } = await supabase
    .from("tags")
    .select("*")
    .eq("workspace_id", membership.workspace_id)
    .order("name");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json(tags ?? []);
}

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: membership } = await supabase
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", user.id)
    .limit(1)
    .single();

  if (!membership) return NextResponse.json({ error: "No workspace" }, { status: 404 });

  const body = await request.json();
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const color = typeof body.color === "string" && body.color.trim() ? body.color.trim() : "#3b82f6";

  if (!name) {
    return NextResponse.json({ error: "Tag name is required" }, { status: 400 });
  }

  // Return existing tag if name already exists (case-insensitive)
  const { data: existing } = await supabase
    .from("tags")
    .select("*")
    .eq("workspace_id", membership.workspace_id)
    .ilike("name", name)
    .limit(1)
    .maybeSingle();

  if (existing) {
    return NextResponse.json(existing);
  }

  const { data: created, error } = await supabase
    .from("tags")
    .insert({
      workspace_id: membership.workspace_id,
      name,
      color,
    })
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json(created, { status: 201 });
}
