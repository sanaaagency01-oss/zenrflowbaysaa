import { describe, it, expect } from "vitest";
import {
  extractSearchTerms,
  matchSnippetsByKeywords,
  type ConversationSnippet,
} from "./inbox-ai-filter";

describe("inbox-ai-filter", () => {
  it("extracts meaningful search terms from Mongolian and English queries", () => {
    expect(extractSearchTerms("gel сонирхож байсан хүмүүс")).toEqual(["gel"]);
    expect(
      extractSearchTerms("deep shoot авах гэж асууж байсан хүмүүсдээ")
    ).toEqual(["deep", "shoot"]);
  });

  it("matches snippets by message text and tag", () => {
    const snippets: ConversationSnippet[] = [
      {
        contactId: "c1",
        conversationId: "conv1",
        displayName: "Bold",
        avatarUrl: null,
        platform: "instagram",
        channelId: "ch1",
        lastInteractionAt: "2026-12-01T00:00:00Z",
        within24h: true,
        tags: [],
        texts: ["Хэрэглэгч: Сайн байна уу gel үнэ хэд вэ?"],
      },
      {
        contactId: "c2",
        conversationId: "conv2",
        displayName: "Sarnai",
        avatarUrl: null,
        platform: "facebook",
        channelId: "ch2",
        lastInteractionAt: "2026-12-01T00:00:00Z",
        within24h: false,
        tags: ["gel-сонирхогч"],
        texts: ["Хэрэглэгч: Баярлалаа"],
      },
      {
        contactId: "c3",
        conversationId: "conv3",
        displayName: "Tuya",
        avatarUrl: null,
        platform: "facebook",
        channelId: "ch2",
        lastInteractionAt: "2026-12-01T00:00:00Z",
        within24h: true,
        tags: ["vip"],
        texts: ["Хэрэглэгч: cream захиалъя"],
      },
    ];

    const matches = matchSnippetsByKeywords(snippets, "gel сонирхож байсан хүмүүс");
    expect(matches).toHaveLength(2);
    expect(matches.map((m) => m.contactId)).toEqual(["c1", "c2"]);
    expect(matches[0].reason).toContain("gel");
    expect(matches[1].reason).toBe("Tag: gel-сонирхогч");
  });
});
