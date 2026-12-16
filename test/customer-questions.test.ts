import { describe, expect, it } from "vitest";
import { questionsBlock, questionsFrom } from "@/lib/customer-questions";

describe("customer questions", () => {
  it("reads Google's questions and related searches, each once", () => {
    const data = {
      related_questions: [{ question: "How much does a pellet stove cost?" }, { question: "how much does a pellet stove cost?" }, { question: "  Are pellet stoves  worth it? " }, {}],
      related_searches: [{ query: "pellet stove near me" }, { query: "" }, null],
    };
    expect(questionsFrom(data)).toEqual({
      questions: ["How much does a pellet stove cost?", "Are pellet stoves worth it?"],
      searches: ["pellet stove near me"],
    });
    expect(questionsFrom({})).toEqual({ questions: [], searches: [] });
  });

  it("adds them after what the field has, within its limit", () => {
    expect(questionsBlock("Free delivery in December.", ["Are pellet stoves worth it?"], ["pellet stove near me"], 500)).toBe(
      "Free delivery in December.\n\nQuestions customers ask on Google:\n- Are pellet stoves worth it?\nRelated searches:\n- pellet stove near me"
    );
    expect(questionsBlock("", ["Q one?"], [], 500)).toBe("Questions customers ask on Google:\n- Q one?");
    expect(questionsBlock("x", [], [], 500)).toBe("x");
    // Too long: lines come off the end until it fits.
    expect(questionsBlock("", ["A?", "B?"], [], 40)).toBe("Questions customers ask on Google:\n- A?");
    expect(questionsBlock("abc", ["A?"], [], 10)).toBe("abc");
  });
});
