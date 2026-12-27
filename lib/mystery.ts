export type Suspect = { id: string; name: string; role: string; avatar: string; bio: string; alibi: string; motive: string };
export type Clue = { id: string; title: string; tag: string; timestamp: string; type: string; content: string; imageId?: string; alt?: string; hidden?: boolean; imageOnly?: boolean };
export type Question = { id: string; label: string; question: string; options: string[] };
export type Mystery = {
  id: string; title: string; subtitle: string; difficulty: string; summary: string;
  victim: { name: string; role: string; timeOfDeath: string; location: string };
  suspects: Suspect[]; evidence: Clue[]; questions: Question[]; answerKey: Record<string, string>;
};

export type RoundBreakdown = {
  correctCount: number;
  totalQuestions: number;
  basePoints: number;
  timeBonus: number;
};

export type RoundRecord = {
  roundNumber: number;
  caseId: string;
  answers: Record<string, string>;
  score: number;
  breakdown: RoundBreakdown;
  timeTakenSeconds: number;
  isSubmitted: boolean;
  submittedAt?: string;
};

export function toPlainAnswers(answers: unknown): Record<string, string> {
  if (!answers) return {};
  if (answers instanceof Map) return Object.fromEntries(answers.entries());
  if (typeof answers === "object" && !Array.isArray(answers)) {
    return Object.fromEntries(
      Object.entries(answers as Record<string, unknown>).filter(([, v]) => typeof v === "string")
    ) as Record<string, string>;
  }
  return {};
}

export function computeCumulativeTotals(
  history: RoundRecord[] = [],
  current?: { score?: number; breakdown?: Partial<RoundBreakdown>; timeTakenSeconds?: number } | null
) {
  let cumulativeScore = 0;
  let totalCorrectCount = 0;
  let totalQuestionsCount = 0;
  let totalTimeTakenSeconds = 0;
  for (const h of history) {
    cumulativeScore += h.score || 0;
    totalCorrectCount += h.breakdown?.correctCount || 0;
    totalQuestionsCount += h.breakdown?.totalQuestions || 0;
    totalTimeTakenSeconds += h.timeTakenSeconds || 0;
  }
  if (current) {
    cumulativeScore += current.score || 0;
    totalCorrectCount += current.breakdown?.correctCount || 0;
    totalQuestionsCount += current.breakdown?.totalQuestions || 0;
    totalTimeTakenSeconds += current.timeTakenSeconds || 0;
  }
  return { cumulativeScore, totalCorrectCount, totalQuestionsCount, totalTimeTakenSeconds };
}

export type Releases = Record<string, Record<string, boolean | number>>;
export function visible(caseId: string, clue: Clue, releases?: Releases) {
  return Boolean(releases?.["c_" + caseId]?.["e_" + clue.id] ?? (clue.hidden === false));
}

// Allow the timer's final request to arrive over a slow connection, with no extra bonus.
export function gradeSubmission(story: Mystery, answers: Record<string, unknown>,
  start: Date | string | null, minutes: number, receivedAt: number) {
  const duration = minutes * 60;
  const elapsed = start ? (receivedAt - new Date(start).getTime()) / 1000 : NaN;
  if (!Number.isFinite(elapsed) || !Number.isFinite(duration) || duration <= 0 || elapsed > duration + 15)
    return { error: "Submission window closed. Please contact the host.", status: 410 } as const;

  const choices = new Map(story.questions.map(q => [q.id, q.options]));
  let correctCount = 0;
  for (const [id, value] of Object.entries(answers)) {
    if (typeof value !== "string" || !choices.get(id)?.includes(value))
      return { error: "Invalid answer. Refresh the case and try again.", status: 400 } as const;
    if (story.answerKey[id] === value) correctCount++;
  }
  const timeTakenSeconds = Math.min(duration, Math.max(0, Math.floor(elapsed)));
  const totalQuestions = story.questions.length;
  const basePoints = baseScore(correctCount, totalQuestions);
  const timeBonus = correctCount ? Math.floor(250 * (duration - timeTakenSeconds) / duration) : 0;
  return { score: basePoints + timeBonus, timeTakenSeconds,
    breakdown: { correctCount, totalQuestions, basePoints, timeBonus } };
}

export function releaseChanges(story: Mystery, clues: Clue[], releases: Releases | undefined, release: boolean, live: boolean) {
  // Booleans describe starting visibility. Only live transitions carry a notification timestamp.
  const value = release && live ? Date.now() : release;
  return Object.fromEntries(clues.filter(e => visible(story.id, e, releases) !== release)
    .map(e => ["e_" + e.id, value]));
}

export function releaseTime(caseId: string, clue: Clue, releases?: Releases) {
  const value = releases?.["c_" + caseId]?.["e_" + clue.id];
  return typeof value === "number" ? value : undefined;
}

export function baseScore(correct: number, count: number) {
  return count ? Math.round(750 * correct / count) : 0;
}

export function normalizeAnswer(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[\s\-_:'"]/g, "") : "";
}

export const validId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
export const imageIdPattern = /^[a-f0-9]{32}$/;

export function validateCase(c: Mystery) {
  const filled = (s: unknown) => typeof s === "string" && !!s.trim();
  if (!c || typeof c.id !== "string" || !validId.test(c.id) || c.id === "random" ||
      !filled(c.title) || !filled(c.summary) || !filled(c.victim?.name))
    return "Enter a case title, the story and a victim name.";
  if (!c.answerKey || typeof c.answerKey !== "object" || Array.isArray(c.answerKey) || !Array.isArray(c.questions) || !c.questions.length ||
      !Array.isArray(c.suspects) || !Array.isArray(c.evidence))
    return "Include at least one question.";
  for (const group of [c.questions, c.suspects, c.evidence]) {
    const ids = new Set<string>();
    for (const item of group) {
      if (typeof item?.id !== "string" || !validId.test(item.id) || ids.has(item.id))
        return "Each entry needs a unique identifier.";
      ids.add(item.id);
    }
  }
  if (c.suspects.some(s => !filled(s.name))) return "Give each suspect a name.";
  for (const e of c.evidence) {
    if (e.imageOnly !== undefined && typeof e.imageOnly !== "boolean") return "Invalid clue setting.";
    if (e.hidden !== undefined && typeof e.hidden !== "boolean") return "Invalid release setting.";
    if (e.imageId && !imageIdPattern.test(e.imageId)) return "Invalid clue image.";
    if (e.imageOnly) {
      if (!e.imageId) return "Upload an image for image-only clues.";
    } else if (!filled(e.title) || !(filled(e.content) || e.imageId)) {
      return "Each clue needs a title and text or an image.";
    }
  }
  for (const q of c.questions) {
    if (["constructor", "prototype", "toString"].includes(q.id) || !filled(q.question) || !Array.isArray(q.options) || q.options.length < 2 ||
        !q.options.every(normalizeAnswer) || new Set(q.options.map(normalizeAnswer)).size !== q.options.length ||
        !q.options.includes(c.answerKey[q.id])) return "Each question needs a prompt, distinct choices and a selected correct answer.";
  }
  const fields = [c.victim, ...c.suspects, ...c.evidence, ...c.questions];
  if ([c.subtitle, c.difficulty].some(v => v != null && typeof v !== "string") ||
      fields.some(item => Object.entries(item).some(([key, value]) =>
        !["options", "points", "hidden", "imageOnly"].includes(key) && typeof value !== "string")))
    return "Invalid field type.";
  return "";
}
