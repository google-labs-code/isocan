/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * **Non-blocking stepped follow-up Q&A (`@isocan/core/follow-up-questions`)**
 * (OS1 ADR 0353 D4–D6, `f80721ab`, `15d45cb3`).
 *
 * Zero runtime dependencies; shared by browser, daemon, and CLI/agent surfaces:
 * - `parseRecommendedLabel`: strips leading/trailing `(Recommended)` into `recommended: true`
 * - `parseFollowUpQuestionsPayload`: strict validator (1–5 questions, 2–4 options,
 *   bounded lengths, unsafe-key rejection, `writeIn` support)
 * - `extractFollowUpQuestions`: streaming-safe extractor that strips complete,
 *   unclosed, and partial-header `os1-questions` / `isocan-questions` fences so
 *   raw JSON never flashes during streaming or leaks into copy/learn actions
 * - `detectPlainProseQuestions`: pure deterministic detector matching question
 *   headings or 2+ explicit non-URL questions while ignoring code blocks,
 *   blockquotes, and single closing pleasantries.
 */

export const FOLLOW_UP_MIN_QUESTIONS = 1;
export const FOLLOW_UP_MAX_QUESTIONS = 5;
export const FOLLOW_UP_MIN_OPTIONS = 2;
export const FOLLOW_UP_MAX_OPTIONS = 4;
export const FOLLOW_UP_MAX_PROMPT_CHARS = 240;
export const FOLLOW_UP_MAX_LABEL_CHARS = 120;
export const FOLLOW_UP_MAX_DESCRIPTION_CHARS = 200;

export interface FollowUpOption {
  readonly label: string;
  readonly value: string;
  readonly description?: string;
  readonly recommended: boolean;
}

export interface FollowUpQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly options: readonly FollowUpOption[];
  readonly multiSelect: boolean;
  readonly writeIn: boolean;
}

export interface FollowUpQuestionSet {
  readonly questions: readonly FollowUpQuestion[];
}

export interface ExtractedFollowUpQuestions {
  /** Markdown with complete, unclosed, or partial-header question fences stripped. */
  readonly cleanMarkdown: string;
  /** Validated question set when a complete valid fence was present, else `null`. */
  readonly questionSet: FollowUpQuestionSet | null;
  /** True when an unclosed or partial-header fence is still streaming in. */
  readonly pendingFence: boolean;
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const RECOMMENDED_PREFIX_RE = /^\(\s*recommended\s*\)\s*[:-]?\s*/i;
const RECOMMENDED_SUFFIX_RE = /\s*\(\s*recommended\s*\)\s*$/i;

/**
 * Strip leading or trailing `(Recommended)` markers into a clean display label
 * plus a boolean flag while preserving the caller's raw value if needed.
 */
export function parseRecommendedLabel(raw: string): {
  readonly label: string;
  readonly recommended: boolean;
} {
  const trimmed = raw.trim();
  if (RECOMMENDED_PREFIX_RE.test(trimmed)) {
    return {
      label: trimmed.replace(RECOMMENDED_PREFIX_RE, "").trim() || trimmed,
      recommended: true,
    };
  }
  if (RECOMMENDED_SUFFIX_RE.test(trimmed)) {
    return {
      label: trimmed.replace(RECOMMENDED_SUFFIX_RE, "").trim() || trimmed,
      recommended: true,
    };
  }
  return { label: trimmed, recommended: false };
}

function hasUnsafeKey(value: unknown, depth = 0): boolean {
  if (depth > 8 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeKey(item, depth + 1));
  }
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key)) return true;
    if (hasUnsafeKey((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

function boundText(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

/**
 * Strictly validate a parsed JSON payload (or raw JSON string) against the
 * ADR 0353 D4 schema (1–5 questions, 2–4 options each, bounded lengths,
 * prototype-pollution key rejection).
 */
export function parseFollowUpQuestionsPayload(raw: unknown): FollowUpQuestionSet | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  if (hasUnsafeKey(obj)) return null;

  const record = obj as Record<string, unknown>;
  const rawQuestions = Array.isArray(record["questions"]) ? record["questions"] : null;
  if (
    !rawQuestions ||
    rawQuestions.length < FOLLOW_UP_MIN_QUESTIONS ||
    rawQuestions.length > FOLLOW_UP_MAX_QUESTIONS
  ) {
    return null;
  }

  const questions: FollowUpQuestion[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < rawQuestions.length; i += 1) {
    const entry = rawQuestions[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const q = entry as Record<string, unknown>;
    const prompt = boundText(q["prompt"] ?? q["question"], FOLLOW_UP_MAX_PROMPT_CHARS);
    if (!prompt) return null;

    const rawId = typeof q["id"] === "string" && q["id"].trim() ? q["id"].trim().slice(0, 48) : `q${i + 1}`;
    const id = seenIds.has(rawId) ? `q${i + 1}` : rawId;
    seenIds.add(id);

    const rawOptions = Array.isArray(q["options"]) ? q["options"] : null;
    if (
      !rawOptions ||
      rawOptions.length < FOLLOW_UP_MIN_OPTIONS ||
      rawOptions.length > FOLLOW_UP_MAX_OPTIONS
    ) {
      return null;
    }

    const options: FollowUpOption[] = [];
    for (const rawOpt of rawOptions) {
      if (typeof rawOpt === "string") {
        const bounded = boundText(rawOpt, FOLLOW_UP_MAX_LABEL_CHARS);
        if (!bounded) return null;
        const parsed = parseRecommendedLabel(bounded);
        options.push({
          label: parsed.label,
          value: bounded,
          recommended: parsed.recommended,
        });
      } else if (rawOpt && typeof rawOpt === "object" && !Array.isArray(rawOpt)) {
        const optRec = rawOpt as Record<string, unknown>;
        const rawLabel = boundText(optRec["label"], FOLLOW_UP_MAX_LABEL_CHARS);
        if (!rawLabel) return null;
        const parsed = parseRecommendedLabel(rawLabel);
        const rawValue = boundText(optRec["value"], FOLLOW_UP_MAX_LABEL_CHARS) ?? rawLabel;
        const description = boundText(optRec["description"], FOLLOW_UP_MAX_DESCRIPTION_CHARS) ?? undefined;
        const recommended = optRec["recommended"] === true || parsed.recommended;
        options.push({
          label: parsed.label,
          value: rawValue,
          ...(description ? { description } : {}),
          recommended,
        });
      } else {
        return null;
      }
    }

    questions.push({
      id,
      prompt,
      options,
      multiSelect: q["multiSelect"] === true || q["isMultiSelect"] === true,
      writeIn: q["writeIn"] !== false,
    });
  }

  return { questions };
}

const COMPLETE_FENCE_RE = /```(?:os1|isocan)-questions[ \t]*\r?\n([\s\S]*?)```/gi;
const UNCLOSED_FENCE_RE = /```(?:os1|isocan)-questions(?:[ \t]*\r?\n[\s\S]*)?$/i;
const PARTIAL_HEADER_RE = /```(?:o(?:s(?:1(?:-(?:q(?:u(?:e(?:s(?:t(?:i(?:o(?:n(?:s)?)?)?)?)?)?)?)?)?)?)?)?|i(?:s(?:o(?:c(?:a(?:n(?:-(?:q(?:u(?:e(?:s(?:t(?:i(?:o(?:n(?:s)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?)$/i;

/**
 * Streaming-safe extractor for ```` ```os1-questions ```` / ```` ```isocan-questions ````
 * fences (OS1 ADR 0353 D4). Strips complete, unclosed, and trailing partial-header
 * fences so raw JSON never flashes mid-stream or leaks into copied text.
 */
export function extractFollowUpQuestions(markdown: string): ExtractedFollowUpQuestions {
  let questionSet: FollowUpQuestionSet | null = null;
  let cleaned = markdown.replace(COMPLETE_FENCE_RE, (_match, body: string) => {
    const parsed = parseFollowUpQuestionsPayload(body);
    if (parsed) {
      questionSet = parsed;
    }
    return "";
  });

  let pendingFence = false;
  if (UNCLOSED_FENCE_RE.test(cleaned)) {
    cleaned = cleaned.replace(UNCLOSED_FENCE_RE, "");
    pendingFence = true;
  } else if (PARTIAL_HEADER_RE.test(cleaned)) {
    cleaned = cleaned.replace(PARTIAL_HEADER_RE, "");
    pendingFence = true;
  }

  return {
    cleanMarkdown: cleaned.replace(/\n{3,}/g, "\n\n").trimEnd(),
    questionSet,
    pendingFence,
  };
}

const QUESTION_HEADING_RE =
  /^#{1,4}\s+(?:(?:open|follow[- ]?up|clarifying|quick)\s+questions?|questions?\s+(?:for\s+you|to\s+decide|before\s+we\s+start))\b/i;

const CLOSING_PLEASANTRY_RE =
  /^(?:would\s+you\s+like\s+(?:me\s+to\s+proceed|anything\s+else|to\s+continue)|want\s+me\s+to\s+(?:continue|proceed|go\s+ahead)|does\s+that\s+(?:help|make\s+sense|look\s+good)|anything\s+else\s+i\s+can\s+help\s+with|let\s+me\s+know\s+if\s+you\s+have\s+any\s+questions|shall\s+i\s+(?:proceed|continue|go\s+ahead))\s*\??$/i;

/**
 * Pure deterministic detector for plain-prose follow-up questions when the
 * model did not emit a structured fence (OS1 ADR 0353 D5).
 *
 * Matches a dedicated question heading OR 2+ explicit non-URL question
 * sentences while ignoring fenced code blocks, blockquotes, and single closing
 * pleasantries.
 */
export function detectPlainProseQuestions(markdown: string): boolean {
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, "");
  const lines = withoutCode.split(/\r?\n/);
  let explicitQuestions = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(">")) continue;
    if (QUESTION_HEADING_RE.test(trimmed)) return true;

    // Strip URLs and inline code before counting `?` endings so query strings never count.
    const withoutUrls = trimmed
      .replace(/`[^`]*`/g, "")
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/^[-*+]\s+|^\d+[.)]\s+/, "")
      .trim();
    if (!withoutUrls.endsWith("?")) continue;
    if (CLOSING_PLEASANTRY_RE.test(withoutUrls)) continue;
    explicitQuestions += 1;
    if (explicitQuestions >= 2) return true;
  }

  return false;
}
