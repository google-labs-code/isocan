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
export declare const CONTEXT_BUDGETS: {
    readonly project: 1800;
    readonly personal: 1200;
    readonly history: 1200;
};
type MemoryTier = keyof typeof CONTEXT_BUDGETS;
/** Six facets for the Living User Model on a person's private "About you" canvas (OS1 ADR 0377 P2). */
export declare const MEMORY_FACETS: readonly ["identity_and_domains", "goals_and_active_bets", "problem_solving_and_cognition", "social_and_communication", "quality_and_taste_bar", "skills_and_growth_edges"];
/** Union of the six personal memory facet keys. */
export type MemoryFacet = (typeof MEMORY_FACETS)[number];
/**
 * Normalize a personal memory facet key to the 6-facet Living User Model
 * (OS1 ADR 0377 P2), remapping legacy 5-facet keys cleanly.
 */
export declare function normalizeMemoryFacet(raw: string | null | undefined): MemoryFacet | undefined;
/** Minimum distinct sessions before a style habit may enter automatically (OS1 ADR 0377 P7). */
export declare const AUTO_HABIT_MIN_SESSIONS = 3;
/** Opt-in candid coaching intensity levels (OS1 ADR 0377 P6). */
export declare const COACHING_INTENSITIES: readonly ["off", "gentle", "candid"];
type CoachingIntensity = (typeof COACHING_INTENSITIES)[number];
/** Two-tier consent status for learned personalization rules (OS1 ADR 0377 P7). */
type PreferenceTrustTier = "auto_habit" | "pending_confirmation" | "confirmed";
/** Category of a candidate learned preference (OS1 ADR 0377 P7). */
type PreferenceCategory = "style_habit" | "goal" | "hard_constraint" | "growth_edge" | "character_dial";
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
export declare function classifyPreferenceTrustTier(opts: {
    readonly category: PreferenceCategory;
    readonly sessionCount: number;
    readonly confirmedByUser?: boolean;
}): PreferenceTrustTier;
/**
 * Filter implicit preference capture so casual voice chatter (`"No worries..."`,
 * bare `"no"`, `"please"`, `"use"`) is never saved as a learned preference
 * (OS1 ADR 0377 Phase 0 `cb6dec13`).
 */
export declare function shouldSaveImplicitPreference(utterance: string | null | undefined): boolean;
/**
 * Render active Tier-0 `<working_agreement>` guidance for Chat/Live prompts
 * (OS1 ADR 0377 P3/P6/P7). Excludes `"pending_confirmation"` rules until
 * explicitly accepted by the user.
 */
export declare function formatWorkingAgreementPrompt(opts: {
    readonly rules: readonly WorkingAgreementRule[];
    readonly coachingIntensity?: CoachingIntensity;
    readonly userRole?: string;
}): string;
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
/** Return active working-profile entries as of `nowIso`. */
export declare function activeWorkingProfileEntries(profile: WorkingProfile, nowIso?: string): WorkingProfileEntry[];
/**
 * Expire a working-profile entry by id — succeeds even when the entry carries
 * a future `validUntil` timestamp (OS1 fixes 196b00a1 / 7f220036).
 */
export declare function expireWorkingProfileEntry(profile: WorkingProfile, id: string, nowIso?: string): {
    profile: WorkingProfile;
    changed: boolean;
};
/** Cascading erasure: remove all working-profile entries tied to a deleted or forgotten canvas. */
export declare function eraseCanvasFromWorkingProfile(profile: WorkingProfile, canvasId: string): {
    profile: WorkingProfile;
    removedCount: number;
};
/** Clear all entries from a working profile. */
export declare function clearWorkingProfile(): WorkingProfile;
/** Default number of starter canvases generated by onboarding (ADR 0372 D6). */
export declare const ONBOARDING_DEFAULT_CANVASES = 2;
/** Hard cap on total starter canvases generated in one onboarding run (ADR 0372 D6). */
export declare const ONBOARDING_MAX_CANVASES = 3;
/** Maximum read-only Workspace discovery lookback window in days (ADR 0372 D8). */
export declare const ONBOARDING_DISCOVERY_MAX_DAYS = 14;
/**
 * Seed a person's {@link WorkingProfile} from conversational onboarding answers
 * (OS1 ADR 0372 D4): validates/strips control chars, caps entry count and byte
 * size, and preserves prior non-conflicting entries.
 */
export declare function seedWorkingProfileFromOnboarding(profile: WorkingProfile, seed: {
    readonly userRole?: string;
    readonly activeObjectives?: readonly string[];
    readonly hardConstraints?: readonly string[];
    readonly communicationPreferences?: readonly string[];
}, nowIso?: string): WorkingProfile;
/** Clamp onboarding Workspace discovery lookback days strictly to `[1, 14]` (ADR 0372 D8). */
export declare function clampOnboardingDiscoveryDays(rawDays: number | null | undefined): number;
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
export declare function planOnboardingStarterCanvases(opts: {
    readonly primaryTitle?: string;
    readonly secondaryFocus?: string;
    readonly isSharedCanvas?: boolean;
}): {
    readonly ok: true;
    readonly canvases: readonly OnboardingStarterCanvasPlan[];
} | {
    readonly ok: false;
    readonly reason: "shared_canvas_forbidden";
};
/** Fixed section order of a project reflection document (`role: reflection`). */
export declare const REFLECTION_SECTIONS: readonly ["Your project guidance", "Current intent", "Goals", "Themes & meaning", "Canvas state", "Decisions and constraints", "Open threads", "Mode corrections"];
/** Union of canonical reflection document section headings. */
export type ReflectionSection = (typeof REFLECTION_SECTIONS)[number];
/** Parsed structure of a versioned canvas reflection document. */
export interface ReflectionDoc {
    title?: string;
    updatedAt?: string;
    sections: Partial<Record<ReflectionSection, string>>;
    extraSections?: Array<{
        heading: string;
        body: string;
    }>;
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
export declare function estimateTokens(text: string): number;
/** Render a structured {@link ReflectionDoc} into canonical markdown. */
export declare function renderReflectionDoc(doc: ReflectionDoc): string;
/** Parse canonical reflection markdown back into a {@link ReflectionDoc}. */
export declare function parseReflectionDoc(markdown: string): ReflectionDoc;
/**
 * Pack Tier-1 (project guidance + reflection, personal) and Tier-2 (history)
 * memory context within strict per-tier token budgets.
 *
 * Explicit project guidance is ALWAYS packed first in the project tier before
 * reflection sections.
 */
export declare function packMemoryContext(input: PackMemoryContextInput): PackedMemoryContext;
export {};
