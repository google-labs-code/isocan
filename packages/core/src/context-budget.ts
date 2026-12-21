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
 * **Context budgets and memory packing** (Open Stitch Phase 5, ADR 0035 / 0139 / 0223).
 *
 * Three strict token ceilings keep agent prompts bounded across turns:
 * - `project`: 1,800 tokens (explicit project guidance first, then reflection sections)
 * - `personal`: 1,200 tokens (private observations from the person's "About you" canvas)
 * - `history`: 1,200 tokens (Tier-2 search passages across admitted canvases)
 */

/** Strict token ceilings for project, personal, and history memory tiers. */
export const CONTEXT_BUDGETS = {
  project: 1800,
  personal: 1200,
  history: 1200,
} as const;

type MemoryTier = keyof typeof CONTEXT_BUDGETS;

/** Six facets for the Living User Model on a person's private "About you" canvas (OS1 ADR 0377 P2). */
export const MEMORY_FACETS = [
  "identity_and_domains",
  "goals_and_active_bets",
  "problem_solving_and_cognition",
  "social_and_communication",
  "quality_and_taste_bar",
  "skills_and_growth_edges",
] as const;

/** Union of the six personal memory facet keys. */
export type MemoryFacet = (typeof MEMORY_FACETS)[number];

const MEMORY_FACET_SET: ReadonlySet<string> = new Set(MEMORY_FACETS);
const LEGACY_FACET_MAP: ReadonlyMap<string, MemoryFacet> = new Map([
  ["workflow_and_modality_patterns", "quality_and_taste_bar"],
  ["collaboration_intuition", "social_and_communication"],
]);

/**
 * Normalize a personal memory facet key to the 6-facet Living User Model
 * (OS1 ADR 0377 P2), remapping legacy 5-facet keys cleanly.
 */
export function normalizeMemoryFacet(raw: string | null | undefined): MemoryFacet | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (MEMORY_FACET_SET.has(trimmed)) return trimmed as MemoryFacet;
  return LEGACY_FACET_MAP.get(trimmed);
}

/** Minimum distinct sessions before a style habit may enter automatically (OS1 ADR 0377 P7). */
export const AUTO_HABIT_MIN_SESSIONS = 3;

/** Opt-in candid coaching intensity levels (OS1 ADR 0377 P6). */
export const COACHING_INTENSITIES = ["off", "gentle", "candid"] as const;
type CoachingIntensity = (typeof COACHING_INTENSITIES)[number];

/** Two-tier consent status for learned personalization rules (OS1 ADR 0377 P7). */
type PreferenceTrustTier = "auto_habit" | "pending_confirmation" | "confirmed";

/** Category of a candidate learned preference (OS1 ADR 0377 P7). */
type PreferenceCategory =
  | "style_habit"
  | "goal"
  | "hard_constraint"
  | "growth_edge"
  | "character_dial";

/** One situational `"when X -> do Y"` collaboration rule inside Tier-0 `<working_agreement>` (OS1 ADR 0377 P3). */
interface WorkingAgreementRule {
  readonly id?: string;
  readonly when: string;
  readonly then: string;
  readonly trustTier: PreferenceTrustTier;
  readonly sessionCount?: number;
}

/**
 * Classify a learned preference under ADR 0377 P7 two-tier trust & consent:
 * - Core goals, hard constraints, growth edges, and character dial changes
 *   ALWAYS land as `"pending_confirmation"` unless explicitly confirmed.
 * - Style habits become `"auto_habit"` only after corroboration across
 *   `>= AUTO_HABIT_MIN_SESSIONS` (3) distinct sessions.
 */
export function classifyPreferenceTrustTier(opts: {
  readonly category: PreferenceCategory;
  readonly sessionCount: number;
  readonly confirmedByUser?: boolean;
}): PreferenceTrustTier {
  if (opts.confirmedByUser) return "confirmed";
  if (opts.category !== "style_habit") return "pending_confirmation";
  return opts.sessionCount >= AUTO_HABIT_MIN_SESSIONS ? "auto_habit" : "pending_confirmation";
}

const VOICE_CHATTER_EXACT_RE =
  /^(?:no|nope|nah|yes|yeah|yep|ok|okay|sure|thanks|thank you|got it|sounds good|no worries|never mind|nevermind|all good|cool|great|nice|please|use it|make it|do it)[.!?, ]*$/i;
const DURABLE_PREFERENCE_SIGNAL_RE =
  /\b(?:prefer|always|never|avoid|default to|don't ever|do not ever|keep .* concise|keep .* brief|format as|write in|speak in|push back|call out)\b/i;

/**
 * Filter implicit preference capture so casual voice chatter (`"No worries..."`,
 * bare `"no"`, `"please"`, `"use"`) is never saved as a learned preference
 * (OS1 ADR 0377 Phase 0 `cb6dec13`).
 */
export function shouldSaveImplicitPreference(utterance: string | null | undefined): boolean {
  if (typeof utterance !== "string") return false;
  const trimmed = utterance.trim().replace(/\s+/g, " ");
  if (trimmed.length < 14 || trimmed.length > 280) return false;
  if (VOICE_CHATTER_EXACT_RE.test(trimmed)) return false;
  if (/^(?:no worries|all good|sounds good|yeah no|oh no)\b/i.test(trimmed)) return false;
  return DURABLE_PREFERENCE_SIGNAL_RE.test(trimmed);
}

/**
 * Render active Tier-0 `<working_agreement>` guidance for Chat/Live prompts
 * (OS1 ADR 0377 P3/P6/P7). Excludes `"pending_confirmation"` rules until
 * explicitly accepted by the user.
 */
export function formatWorkingAgreementPrompt(opts: {
  readonly rules: readonly WorkingAgreementRule[];
  readonly coachingIntensity?: CoachingIntensity;
  readonly userRole?: string;
}): string {
  const active = opts.rules.filter(
    (r) => (r.trustTier === "confirmed" || r.trustTier === "auto_habit") && r.when.trim() && r.then.trim(),
  );
  const lines: string[] = [];
  if (opts.userRole?.trim()) {
    lines.push(`Role: ${opts.userRole.trim()}`);
  }
  if (opts.coachingIntensity && opts.coachingIntensity !== "off") {
    lines.push(`Coaching: ${opts.coachingIntensity}`);
  }
  for (const rule of active) {
    lines.push(`- When ${rule.when.trim()} -> ${rule.then.trim()}`);
  }
  if (lines.length === 0) return "";
  return `<working_agreement>\n${lines.join("\n")}\n</working_agreement>`;
}

/** Structured working-profile entry kind (OS1 Chief-of-Staff Stage 1). */
type WorkingProfileKind = "objective" | "constraint" | "decision";

/** One structured entry in a person's working profile ("About you"). */
interface WorkingProfileEntry {
  readonly id: string;
  readonly kind: WorkingProfileKind;
  readonly text: string;
  /** Optional canvas that originated this entry, for cascading erasure on delete/Forget. */
  readonly canvasId?: string;
  readonly createdAt: string;
  /** Optional ISO expiry timestamp; entries past `validUntil` are inactive. */
  readonly validUntil?: string;
  /** Set when explicitly removed/expired (even if `validUntil` is in the future). */
  readonly expiredAt?: string;
}

/** Collection of active and expired working-profile entries for a person. */
export interface WorkingProfile {
  /** Self-described role captured during onboarding or profile settings (OS1 ADR 0372 D4). */
  readonly userRole?: string;
  /** Compact communication/working style defaults (OS1 ADR 0372 D4). */
  readonly communicationPreferences?: readonly string[];
  readonly entries: readonly WorkingProfileEntry[];
}

/** True when a working-profile entry has not been expired and has not passed `validUntil`. */
function isWorkingProfileEntryActive(
  entry: WorkingProfileEntry,
  nowIso: string = new Date().toISOString(),
): boolean {
  if (entry.expiredAt) return false;
  if (entry.validUntil && entry.validUntil <= nowIso) return false;
  return true;
}

/** Return active working-profile entries as of `nowIso`. */
export function activeWorkingProfileEntries(
  profile: WorkingProfile,
  nowIso: string = new Date().toISOString(),
): WorkingProfileEntry[] {
  return profile.entries.filter((e) => isWorkingProfileEntryActive(e, nowIso));
}

/**
 * Expire a working-profile entry by id — succeeds even when the entry carries
 * a future `validUntil` timestamp (OS1 fixes 196b00a1 / 7f220036).
 */
export function expireWorkingProfileEntry(
  profile: WorkingProfile,
  id: string,
  nowIso: string = new Date().toISOString(),
): { profile: WorkingProfile; changed: boolean } {
  let changed = false;
  const entries = profile.entries.map((entry) => {
    if (entry.id !== id || entry.expiredAt) return entry;
    changed = true;
    return { ...entry, expiredAt: nowIso };
  });
  return { profile: { ...profile, entries }, changed };
}

/** Cascading erasure: remove all working-profile entries tied to a deleted or forgotten canvas. */
export function eraseCanvasFromWorkingProfile(
  profile: WorkingProfile,
  canvasId: string,
): { profile: WorkingProfile; removedCount: number } {
  const kept = profile.entries.filter((e) => e.canvasId !== canvasId);
  return { profile: { ...profile, entries: kept }, removedCount: profile.entries.length - kept.length };
}

/** Clear all entries from a working profile. */
export function clearWorkingProfile(): WorkingProfile {
  return { entries: [] };
}

/* -------------------------------------------------------------------------- */
/* Onboarding Working Profile seeding & starter canvas lineup (OS1 ADR 0372)  */
/* -------------------------------------------------------------------------- */

/** Default number of starter canvases generated by onboarding (ADR 0372 D6). */
export const ONBOARDING_DEFAULT_CANVASES = 2;
/** Hard cap on total starter canvases generated in one onboarding run (ADR 0372 D6). */
export const ONBOARDING_MAX_CANVASES = 3;
/** Maximum read-only Workspace discovery lookback window in days (ADR 0372 D8). */
export const ONBOARDING_DISCOVERY_MAX_DAYS = 14;

const ONBOARDING_MAX_ITEMS_PER_KIND = 8;
const ONBOARDING_MAX_FIELD_CHARS = 240;

function cleanOnboardingText(raw: string | null | undefined, maxChars = ONBOARDING_MAX_FIELD_CHARS): string {
  if (typeof raw !== "string") return "";
  // Strip C0/C1 control chars (including NUL) and collapse runs of whitespace.
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      out += " ";
    } else {
      out += raw[i]!;
    }
  }
  const collapsed = out.replace(/\s+/g, " ").trim();
  return collapsed.length > maxChars ? collapsed.slice(0, maxChars).trimEnd() : collapsed;
}

/**
 * Seed a person's {@link WorkingProfile} from conversational onboarding answers
 * (OS1 ADR 0372 D4): validates/strips control chars, caps entry count and byte
 * size, and preserves prior non-conflicting entries.
 */
export function seedWorkingProfileFromOnboarding(
  profile: WorkingProfile,
  seed: {
    readonly userRole?: string;
    readonly activeObjectives?: readonly string[];
    readonly hardConstraints?: readonly string[];
    readonly communicationPreferences?: readonly string[];
  },
  nowIso: string = new Date().toISOString(),
): WorkingProfile {
  const userRole = cleanOnboardingText(seed.userRole, 120) || profile.userRole;
  const dedupeList = (items: readonly string[] | undefined): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of items ?? []) {
      const cleaned = cleanOnboardingText(raw);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= ONBOARDING_MAX_ITEMS_PER_KIND) break;
    }
    return out;
  };

  const prefs = dedupeList(seed.communicationPreferences);
  const communicationPreferences = prefs.length > 0 ? prefs : profile.communicationPreferences;
  const existingKeys = new Set(
    profile.entries.filter((e) => !e.expiredAt).map((e) => `${e.kind}:${e.text.toLowerCase()}`),
  );
  const nextEntries: WorkingProfileEntry[] = [...profile.entries];
  let seq = 1;

  const pushKind = (kind: WorkingProfileKind, list: readonly string[] | undefined) => {
    for (const text of dedupeList(list)) {
      const key = `${kind}:${text.toLowerCase()}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      nextEntries.push({
        id: `onboard_${kind}_${seq++}`,
        kind,
        text,
        createdAt: nowIso,
      });
    }
  };

  pushKind("objective", seed.activeObjectives);
  pushKind("constraint", seed.hardConstraints);

  return {
    ...(userRole ? { userRole } : {}),
    ...(communicationPreferences && communicationPreferences.length > 0
      ? { communicationPreferences }
      : {}),
    entries: nextEntries,
  };
}

/** Clamp onboarding Workspace discovery lookback days strictly to `[1, 14]` (ADR 0372 D8). */
export function clampOnboardingDiscoveryDays(rawDays: number | null | undefined): number {
  if (typeof rawDays !== "number" || !Number.isFinite(rawDays)) return ONBOARDING_DISCOVERY_MAX_DAYS;
  return Math.max(1, Math.min(ONBOARDING_DISCOVERY_MAX_DAYS, Math.floor(rawDays)));
}

/** Planned starter canvas entry produced by {@link planOnboardingStarterCanvases}. */
interface OnboardingStarterCanvasPlan {
  readonly role: "primary_workspace" | "asset_studio" | "secondary_focus";
  readonly title: string;
  readonly morphInPlace: boolean;
  readonly seededVisualCount?: number;
  readonly seededEmptyFrameCount?: number;
}

/**
 * Plan the bounded onboarding starter canvas lineup (OS1 ADR 0372 D2/D6/D10):
 * - Always refuses shared-canvas scope (`isSharedCanvas: true`).
 * - Generates 2 default canvases: the morphed primary workspace + a grounded
 *   Creative / Slide Asset Studio (`2` visuals + `1` ready-to-prompt frame).
 * - Adds at most 1 optional 3rd sibling canvas when `secondaryFocus` is given
 *   (hard cap: {@link ONBOARDING_MAX_CANVASES}).
 */
export function planOnboardingStarterCanvases(opts: {
  readonly primaryTitle?: string;
  readonly secondaryFocus?: string;
  readonly isSharedCanvas?: boolean;
}): { readonly ok: true; readonly canvases: readonly OnboardingStarterCanvasPlan[] } | { readonly ok: false; readonly reason: "shared_canvas_forbidden" } {
  if (opts.isSharedCanvas) {
    return { ok: false, reason: "shared_canvas_forbidden" };
  }
  const primaryTitle = cleanOnboardingText(opts.primaryTitle, 80) || "Active Workspace";
  const canvases: OnboardingStarterCanvasPlan[] = [
    {
      role: "primary_workspace",
      title: primaryTitle,
      morphInPlace: true,
    },
    {
      role: "asset_studio",
      title: "Creative / Slide Asset Studio",
      morphInPlace: false,
      seededVisualCount: 2,
      seededEmptyFrameCount: 1,
    },
  ];
  const secondary = cleanOnboardingText(opts.secondaryFocus, 80);
  if (secondary && canvases.length < ONBOARDING_MAX_CANVASES) {
    canvases.push({
      role: "secondary_focus",
      title: secondary,
      morphInPlace: false,
    });
  }
  return { ok: true, canvases };
}

/** Fixed section order of a project reflection document (`role: reflection`). */
export const REFLECTION_SECTIONS = [
  "Your project guidance",
  "Current intent",
  "Goals",
  "Themes & meaning",
  "Canvas state",
  "Decisions and constraints",
  "Open threads",
  "Mode corrections",
] as const;

/** Union of canonical reflection document section headings. */
export type ReflectionSection = (typeof REFLECTION_SECTIONS)[number];

/** Parsed structure of a versioned canvas reflection document. */
export interface ReflectionDoc {
  title?: string;
  updatedAt?: string;
  sections: Partial<Record<ReflectionSection, string>>;
  extraSections?: Array<{ heading: string; body: string }>;
}

interface PersonalObservationInput {
  id?: string;
  facet?: MemoryFacet | string;
  text: string;
  confidence?: number;
  proofs?: number;
}

interface HistoryPassageInput {
  id?: string;
  canvasId?: string;
  itemId?: string;
  title?: string;
  text: string;
  score?: number;
}

interface PackMemoryContextInput {
  projectGuidance?: string | readonly string[];
  reflection?: ReflectionDoc | string;
  personalObservations?: readonly PersonalObservationInput[];
  historyPassages?: readonly HistoryPassageInput[];
  budgets?: Partial<Record<MemoryTier, number>>;
}

interface PackedMemoryContext {
  project: string;
  personal: string;
  history: string;
  tokens: {
    project: number;
    personal: number;
    history: number;
    total: number;
  };
  included: {
    guidanceCount: number;
    reflectionSections: string[];
    personalCount: number;
    historyCount: number;
  };
  truncated: {
    project: boolean;
    personal: boolean;
    history: boolean;
  };
}

/** Deterministic token estimate (~4 characters per token). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/** Truncate text so `estimateTokens(out) <= maxTokens`. */
function clipToTokenBudget(text: string, maxTokens: number): string {
  if (maxTokens <= 0 || !text) return "";
  if (estimateTokens(text) <= maxTokens) return text;
  const maxChars = maxTokens * 4;
  if (maxChars <= 1) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

/** Render a structured {@link ReflectionDoc} into canonical markdown. */
export function renderReflectionDoc(doc: ReflectionDoc): string {
  const lines: string[] = [`# ${doc.title?.trim() || "Project Reflection"}`];
  if (doc.updatedAt?.trim()) {
    lines.push("", `_Updated: ${doc.updatedAt.trim()}_`);
  }
  for (const section of REFLECTION_SECTIONS) {
    const body = doc.sections[section]?.trim();
    if (!body) continue;
    lines.push("", `## ${section}`, "", body);
  }
  for (const extra of doc.extraSections ?? []) {
    const heading = extra.heading.trim();
    const body = extra.body.trim();
    if (!heading || !body) continue;
    lines.push("", `## ${heading}`, "", body);
  }
  return `${lines.join("\n")}\n`;
}

const SECTION_BY_LOWER = new Map<string, ReflectionSection>(
  REFLECTION_SECTIONS.map((s) => [s.toLowerCase(), s]),
);

/** Parse canonical reflection markdown back into a {@link ReflectionDoc}. */
export function parseReflectionDoc(markdown: string): ReflectionDoc {
  const sections: Partial<Record<ReflectionSection, string>> = {};
  const extraSections: Array<{ heading: string; body: string }> = [];
  let title: string | undefined;
  let updatedAt: string | undefined;
  let currentHeading: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (!currentHeading) return;
    const body = buffer.join("\n").trim();
    buffer = [];
    if (!body) return;
    const known = SECTION_BY_LOWER.get(currentHeading.toLowerCase());
    if (known) {
      sections[known] = body;
    } else {
      extraSections.push({ heading: currentHeading, body });
    }
  };

  for (const line of markdown.split(/\r?\n/)) {
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1 && !title && !currentHeading) {
      title = h1[1]!.trim();
      continue;
    }
    const upd = /^_?Updated:\s*(.+?)_?$/i.exec(line.trim());
    if (upd && !currentHeading && !updatedAt) {
      updatedAt = upd[1]!.trim();
      continue;
    }
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      flush();
      currentHeading = h2[1]!.trim();
      continue;
    }
    if (currentHeading) {
      buffer.push(line);
    }
  }
  flush();

  return {
    ...(title ? { title } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    sections,
    ...(extraSections.length > 0 ? { extraSections } : {}),
  };
}

/**
 * Pack Tier-1 (project guidance + reflection, personal) and Tier-2 (history)
 * memory context within strict per-tier token budgets.
 *
 * Explicit project guidance is ALWAYS packed first in the project tier before
 * reflection sections.
 */
export function packMemoryContext(input: PackMemoryContextInput): PackedMemoryContext {
  const budgets = {
    project: input.budgets?.project ?? CONTEXT_BUDGETS.project,
    personal: input.budgets?.personal ?? CONTEXT_BUDGETS.personal,
    history: input.budgets?.history ?? CONTEXT_BUDGETS.history,
  };

  // --- 1. Project tier: explicit guidance FIRST, then reflection sections ---
  const parsedReflection =
    typeof input.reflection === "string"
      ? parseReflectionDoc(input.reflection)
      : input.reflection;

  const guidanceItems: string[] = [];
  if (typeof input.projectGuidance === "string") {
    if (input.projectGuidance.trim()) guidanceItems.push(input.projectGuidance.trim());
  } else if (Array.isArray(input.projectGuidance)) {
    for (const g of input.projectGuidance) {
      if (g.trim()) guidanceItems.push(g.trim());
    }
  }
  if (guidanceItems.length === 0 && parsedReflection?.sections["Your project guidance"]?.trim()) {
    guidanceItems.push(parsedReflection.sections["Your project guidance"]!.trim());
  }

  const projectParts: string[] = [];
  let projectTokens = 0;
  let projectTruncated = false;
  let guidanceCount = 0;
  const reflectionSections: string[] = [];

  if (guidanceItems.length > 0) {
    const guidanceBlock = `## Your project guidance\n\n${guidanceItems.join("\n")}`;
    const cost = estimateTokens(guidanceBlock);
    if (projectTokens + cost <= budgets.project) {
      projectParts.push(guidanceBlock);
      projectTokens += cost;
      guidanceCount = guidanceItems.length;
    } else {
      const clipped = clipToTokenBudget(guidanceBlock, budgets.project - projectTokens);
      if (clipped) {
        projectParts.push(clipped);
        projectTokens += estimateTokens(clipped);
        guidanceCount = guidanceItems.length;
      }
      projectTruncated = true;
    }
  }

  if (parsedReflection && !projectTruncated) {
    for (const section of REFLECTION_SECTIONS) {
      if (section === "Your project guidance") continue;
      const body = parsedReflection.sections[section]?.trim();
      if (!body) continue;
      const block = `## ${section}\n\n${body}`;
      const separatorCost = projectParts.length > 0 ? 1 : 0;
      const cost = estimateTokens(block) + separatorCost;
      if (projectTokens + cost <= budgets.project) {
        projectParts.push(block);
        projectTokens += cost;
        reflectionSections.push(section);
      } else {
        projectTruncated = true;
      }
    }
  }

  // --- 2. Personal tier ---
  const personalParts: string[] = [];
  let personalTokens = 0;
  let personalTruncated = false;
  let personalCount = 0;
  const sortedPersonal = [...(input.personalObservations ?? [])].sort((a, b) => {
    const confDiff = (b.confidence ?? 0) - (a.confidence ?? 0);
    if (confDiff !== 0) return confDiff;
    return (b.proofs ?? 0) - (a.proofs ?? 0);
  });
  for (const obs of sortedPersonal) {
    const text = obs.text.trim();
    if (!text) continue;
    const prefix = obs.facet ? `[${obs.facet}] ` : "";
    const line = `- ${prefix}${text}`;
    const cost = estimateTokens(line);
    if (personalTokens + cost <= budgets.personal) {
      personalParts.push(line);
      personalTokens += cost;
      personalCount++;
    } else {
      personalTruncated = true;
    }
  }

  // --- 3. History tier ---
  const historyParts: string[] = [];
  let historyTokens = 0;
  let historyTruncated = false;
  let historyCount = 0;
  for (const passage of input.historyPassages ?? []) {
    const text = passage.text.trim();
    if (!text) continue;
    const header = [passage.canvasId, passage.itemId, passage.title].filter(Boolean).join(" · ");
    const block = header ? `[${header}] ${text}` : text;
    const cost = estimateTokens(block);
    if (historyTokens + cost <= budgets.history) {
      historyParts.push(block);
      historyTokens += cost;
      historyCount++;
    } else {
      historyTruncated = true;
    }
  }

  const project = projectParts.join("\n\n");
  const personal = personalParts.join("\n");
  const history = historyParts.join("\n\n");

  const actualProject = estimateTokens(project);
  const actualPersonal = estimateTokens(personal);
  const actualHistory = estimateTokens(history);

  return {
    project,
    personal,
    history,
    tokens: {
      project: actualProject,
      personal: actualPersonal,
      history: actualHistory,
      total: actualProject + actualPersonal + actualHistory,
    },
    included: {
      guidanceCount,
      reflectionSections,
      personalCount,
      historyCount,
    },
    truncated: {
      project: projectTruncated,
      personal: personalTruncated,
      history: historyTruncated,
    },
  };
}
