// Customer questions for Content and Campaign Plans: Google's "People also ask"
// questions and related searches for a topic (SearchApi engine google), and the
// lines they add to a draft's key points or a plan's notes. Pure, unit-tested.

export const MAX_TOPIC_CHARS = 120;
export const MAX_QUESTIONS = 10;

const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export function questionsFrom(data: Record<string, unknown>): { questions: string[]; searches: string[] } {
  const questions: string[] = [];
  for (const raw of Array.isArray(data.related_questions) ? data.related_questions : []) {
    const q = clean((raw as Record<string, unknown> | null)?.question);
    if (q && !questions.some((x) => x.toLowerCase() === q.toLowerCase())) questions.push(q);
    if (questions.length >= MAX_QUESTIONS) break;
  }
  const searches: string[] = [];
  for (const raw of Array.isArray(data.related_searches) ? data.related_searches : []) {
    const q = clean((raw as Record<string, unknown> | null)?.query, 120);
    if (q && !searches.some((x) => x.toLowerCase() === q.toLowerCase())) searches.push(q);
    if (searches.length >= MAX_QUESTIONS) break;
  }
  return { questions, searches };
}

// The block added to the field (after what's there), cut to fit its limit.
export function questionsBlock(current: string, questions: string[], searches: string[], limit: number): string {
  const lines: string[] = [];
  if (questions.length) lines.push("Questions customers ask on Google:", ...questions.map((q) => `- ${q}`));
  if (searches.length) lines.push("Related searches:", ...searches.map((q) => `- ${q}`));
  if (!lines.length) return current;
  const base = current.trimEnd();
  let out = `${base}${base ? "\n\n" : ""}${lines.join("\n")}`;
  while (out.length > limit && lines.length > 1) {
    lines.pop();
    out = `${base}${base ? "\n\n" : ""}${lines.join("\n")}`;
  }
  return out.length > limit ? current : out;
}
