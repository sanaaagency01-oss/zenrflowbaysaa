import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ contactId: string }> }
) {
  const { contactId } = await params;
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

  // Verify contact belongs to workspace
  const { data: contact } = await supabase
    .from("contacts")
    .select("id")
    .eq("id", contactId)
    .eq("workspace_id", membership.workspace_id)
    .single();

  if (!contact) {
    return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  }

  const body = await request.json();
  let tagId: string | undefined = body.tagId;
  let tagRow = null;

  if (!tagId && typeof body.tagName === "string" && body.tagName.trim()) {
    const cleanName = body.tagName.trim();
    const color =
      typeof body.color === "string" && body.color.trim()
        ? body.color.trim()
        : "#3b82f6";

    const { data: existingTag } = await supabase
      .from("tags")
      .select("*")
      .eq("workspace_id", membership.workspace_id)
      .ilike("name", cleanName)
      .limit(1)
      .maybeSingle();

    if (existingTag) {
      tagId = existingTag.id;
      tagRow = existingTag;
    } else {
      const { data: createdTag, error: createTagErr } = await supabase
        .from("tags")
        .insert({
          workspace_id: membership.workspace_id,
          name: cleanName,
          color,
        })
        .select("*")
        .single();

      if (createTagErr || !createdTag) {
        return NextResponse.json(
          { error: createTagErr?.message || "Failed to create tag" },
          { status: 500 }
        );
      }
      tagId = createdTag.id;
      tagRow = createdTag;
    }
  } else if (tagId) {
    const { data: foundTag } = await supabase
      .from("tags")
      .select("*")
      .eq("id", tagId)
      .eq("workspace_id", membership.workspace_id)
      .single();

    if (!foundTag) {
      return NextResponse.json({ error: "Tag not found" }, { status: 404 });
    }
    tagRow = foundTag;
  }

  if (!tagId) {
    return NextResponse.json(
      { error: "tagId or tagName is required" },
      { status: 400 }
    );
  }

  const { error: upsertErr } = await supabase
    .from("contact_tags")
    .upsert(
      { contact_id: contactId, tag_id: tagId },
      { onConflict: "contact_id,tag_id" }
    );

  if (upsertErr) {
    return NextResponse.json({ error: upsertErr.message }, { status: 500 });
  }

  return NextResponse.json({ tag: tagRow });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ contactId: string }> }
) {
  const { contactId } = await params;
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

  // Verify contact belongs to workspace
  const { data: contact } = await supabase
    .from("contacts")
    .select("id")
    .eq("id", contactId)
    .eq("workspace_id", membership.workspace_id)
    .single();

  if (!contact) {
    return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  }

  let tagId = request.nextUrl.searchParams.get("tagId");
  if (!tagId) {
    try {
      const body = await request.json();
      tagId = body.tagId;
    } catch {
      // ignore empty body
    }
  }

  if (!tagId) {
    return NextResponse.json({ error: "tagId is required" }, { status: 400 });
  }

  const { error } = await supabase
    .from("contact_tags")
    .delete()
    .eq("contact_id", contactId)
    .eq("tag_id", tagId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
