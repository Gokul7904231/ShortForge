export function mapQuizErrorToCode(errors: string[]): string {
  const msg = errors.join(" ").toLowerCase();
  if (msg.includes("missing hook")) return "HOOK_MISSING";
  if (msg.includes("hook score")) return "HOOK_SCORE_LOW";
  if (msg.includes("scene quality")) return "SCENE_QUALITY_LOW";
  if (msg.includes("hashtags")) return "HASHTAGS_INVALID";
  if (msg.includes("title too generic") || msg.includes("generic title")) return "TITLE_GENERIC";
  if (msg.includes("duplicate") && msg.includes("topic")) return "TOPIC_DUPLICATE";
  if (msg.includes("duplicate question")) return "QUESTION_DUPLICATE";
  if (msg.includes("thumbnail")) return "THUMBNAIL_NOT_READY";
  return "QUESTION_INVALID";
}

export function validateQuizContent(quiz: { hook?: string; questions?: any[] }) {
  const errors: string[] = [];
  if (!quiz.hook) errors.push("Missing hook");
  if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    errors.push(`Quiz must contain at least 1 question, got ${quiz.questions?.length ?? 0}`);
  } else {
    const seen = new Set<string>();
    const expectedLength = quiz.questions.length;
    for (let i = 0; i < expectedLength; i++) {
      const q = quiz.questions[i];
      const num = i + 1;
      if (!q.question || typeof q.question !== "string" || q.question.trim().length === 0) {
        errors.push(`Question ${num} text is missing or invalid`);
        continue;
      }
      if (!Array.isArray(q.options) || q.options.length < 2) {
        errors.push(`Question ${num} must have at least 2 options`);
      } else {
        const hasAnswerIndex =
          typeof q.answerIndex === "number" && q.answerIndex >= 0 && q.answerIndex < q.options.length;
        const hasAnswer = typeof q.answer === "string" && q.answer.trim().length > 0;

        if (!hasAnswer && !hasAnswerIndex) {
          errors.push(`Question ${num} is missing a valid answer or answerIndex`);
        } else if (hasAnswer && !hasAnswerIndex && !q.options.includes(q.answer)) {
          errors.push(`Question ${num} answer "${q.answer}" must match one of the options`);
        }
      }

      if (expectedLength === 10) {
        const diff = String(q.difficulty ?? "").toLowerCase();
        if (i >= 0 && i <= 2 && diff !== "easy") {
          errors.push(`Question ${num} difficulty must be 'easy', got '${diff}'`);
        } else if (i >= 3 && i <= 5 && diff !== "medium") {
          errors.push(`Question ${num} difficulty must be 'medium', got '${diff}'`);
        } else if (i >= 6 && i <= 9 && diff !== "hard") {
          errors.push(`Question ${num} difficulty must be 'hard', got '${diff}'`);
        }
      }

      const qText = q.question.trim().toLowerCase();
      if (seen.has(qText)) {
        errors.push(`Duplicate question detected: "${q.question}"`);
      }
      seen.add(qText);
    }
  }
  return {
    approved: errors.length === 0,
    errors,
    code: errors.length ? mapQuizErrorToCode(errors) : (undefined as string | undefined),
  };
}
