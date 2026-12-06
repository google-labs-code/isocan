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
export declare const FOLLOW_UP_MIN_QUESTIONS = 1;
export declare const FOLLOW_UP_MAX_QUESTIONS = 5;
export declare const FOLLOW_UP_MIN_OPTIONS = 2;
export declare const FOLLOW_UP_MAX_OPTIONS = 4;
export declare const FOLLOW_UP_MAX_PROMPT_CHARS = 240;
export declare const FOLLOW_UP_MAX_LABEL_CHARS = 120;
export declare const FOLLOW_UP_MAX_DESCRIPTION_CHARS = 200;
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
/**
 * Strip leading or trailing `(Recommended)` markers into a clean display label
 * plus a boolean flag while preserving the caller's raw value if needed.
 */
export declare function parseRecommendedLabel(raw: string): {
    readonly label: string;
    readonly recommended: boolean;
};
/**
 * Strictly validate a parsed JSON payload (or raw JSON string) against the
 * ADR 0353 D4 schema (1–5 questions, 2–4 options each, bounded lengths,
 * prototype-pollution key rejection).
 */
export declare function parseFollowUpQuestionsPayload(raw: unknown): FollowUpQuestionSet | null;
/**
 * Streaming-safe extractor for ```` ```os1-questions ```` / ```` ```isocan-questions ````
 * fences (OS1 ADR 0353 D4). Strips complete, unclosed, and trailing partial-header
 * fences so raw JSON never flashes mid-stream or leaks into copied text.
 */
export declare function extractFollowUpQuestions(markdown: string): ExtractedFollowUpQuestions;
/**
 * Pure deterministic detector for plain-prose follow-up questions when the
 * model did not emit a structured fence (OS1 ADR 0353 D5).
 *
 * Matches a dedicated question heading OR 2+ explicit non-URL question
 * sentences while ignoring fenced code blocks, blockquotes, and single closing
 * pleasantries.
 */
export declare function detectPlainProseQuestions(markdown: string): boolean;
