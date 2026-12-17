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
import type { CommandMetadata } from "./commands.js";
/**
 * **The rules, in one place, because they are now editable.**
 *
 * They used to be a string literal inside `liveSetup`, which was fine while
 * nobody could see them and wrong the moment somebody could change them: an
 * inspector showing a copy of the rules is an inspector showing something the
 * model may not have been told. One constant, read by the setup builder and
 * written by the page through `/prompt`, is the only way the text on screen
 * and the text in the session can be the same text.
 */
export declare const VOICE_RULES: string;
/**
 * **The text a live session is actually given, built in one place.**
 *
 * Two things call this: the session start, and the inspector. The inspector
 * exists to show what the model is told, so it cannot be allowed a second
 * opinion about what that is — if these ever disagree, the panel is lying.
 */
export declare function voiceInstruction(rules: string, instructions?: {
    source: string;
    text: string;
} | null): string;
export interface PlannedOp {
    /** The operation, as `@isocan/api` sends it. */
    op: {
        type: string;
        [key: string]: unknown;
    };
    /** What to say afterwards, in the person's words. */
    said: string;
}
/**
 * **Gemini's Live API, not transcribe-then-act** (Paul, 11 Sep 2026: *"it
 * should just be sending to the Gemini live api (or whatever the latest
 * is)"*). A stateful bidirectional WebSocket — `BidiGenerateContent` — where
 * audio goes up as 16 kHz PCM and comes back as 24 kHz PCM plus text, and
 * where the model can call the canvas's operations as tools.
 *
 * The custody rule does not change with the protocol: **the harness opens the
 * socket and holds the key; the page only ever sends audio to loopback.** The
 * page capture is already 16 kHz PCM, so nothing here resamples — the page
 * knows its own `AudioContext.sampleRate`, which is the side that has to.
 *
 * Function calling is synchronous: a tool call blocks the conversation until
 * it is answered, which is the right shape for canvas operations — they are
 * one local round trip — and the wrong shape for making a screen. Slow asks
 * belong in the Chat, as the research note says; the tool list here is the
 * fast set.
 *
 * `gemini-3.8-live` verified current on 15 Sep 2026 against Google's Live
 * API docs; the docs call `gemini-3.1-flash-live-preview` a legacy preview
 * and recommend 3.8 Live. A preview name moves; `--model` and
 * `LiveSessionOptions.model` exist so a person can move with it without a
 * release. The id is the manifest's `live` row (`@isocan/core/models`).
 */
export declare const LIVE_MODEL: string;
export declare function liveUrl(key: string, host?: string): string;
/**
 * **The Live socket opened with a one-use token instead of a key** (keys
 * phase 4). A browser holds no key: the daemon mints an ephemeral token
 * (`auth_tokens/…`, `POST /api/m/talk/token`) and the page presents it as
 * `access_token` on the CONSTRAINED method, which ephemeral tokens are valid
 * for only on `v1alpha` — the spelling `@google/genai`'s `live.connect` uses
 * when its key starts `auth_tokens/`.
 */
export declare function liveTokenUrl(token: string, host?: string): string;
/**
 * How a tool's answer should reach a model that did not wait for it. Only
 * meaningful for a `NON_BLOCKING` tool; harmless on the rest.
 *
 * `WHEN_IDLE` rather than `INTERRUPT`: the point of not blocking is that the
 * sentence in progress finishes, and cutting it off to announce that a
 * selection landed undoes the thing this is for.
 */
export declare function toolScheduling(name: string): "WHEN_IDLE" | undefined;
/** Is this one of the tools that may run while the model keeps speaking? */
export declare function viewOnlyTool(name: string): boolean;
/** The tool surface: the canvas's operation vocabulary and read tools,
 * declared so the model calls them directly and decides what to do. */
export declare const LIVE_TOOLS: ({
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            title: {
                type: string;
                description: string;
            };
            text: {
                type: string;
                description: string;
            };
            url: {
                type: string;
                description: string;
            };
            kind: {
                type: string;
                description: string;
            };
            x: {
                type: string;
                description: string;
            };
            y: {
                type: string;
                description: string;
            };
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: never[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            title: {
                type: string;
                description: string;
            };
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            title: {
                type: string;
                description: string;
            };
            description: {
                type: string;
                description: string;
            };
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    /**
     * **"Actually, undo that."**
     *
     * The throwaway clause in the demo and the one isocan is unusually ready
     * for: undo here is PER ACTOR, so a live session undoing its own last
     * operation cannot reach what the person did by hand a moment earlier.
     * That property is worth nothing while the model has no way to ask for it
     * — without this tool it improvises an inverse operation instead, which
     * writes a second op rather than retracting one, leaves the log claiming
     * both happened, and only works at all for operations it can invert from
     * memory. A move can be inverted; a delete or a rename cannot.
     *
     * So the description below is emphatic about retracting rather than
     * compensating: the failure this replaces looked like success.
     */
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required?: never;
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            by_x: {
                type: string;
                description: string;
            };
            by_y: {
                type: string;
                description: string;
            };
            to_x: {
                type: string;
                description: string;
            };
            to_y: {
                type: string;
                description: string;
            };
            beside_ref: {
                type: string;
                description: string;
            };
            side: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description?: never;
            };
            width: {
                type: string;
                description: string;
            };
            height: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            text: {
                type: string;
                description?: never;
            };
            title?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            name: {
                type: string;
                description: string;
            };
            args: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            text: {
                type: string;
                description: string;
            };
            title?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            content: {
                type: string;
                description: string;
            };
            filename: {
                type: string;
                description: string;
            };
            mime: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            body: {
                type: string;
                description: string;
            };
            item_ref: {
                type: string;
                description: string;
            };
            x: {
                type: string;
                description: string;
            };
            y: {
                type: string;
                description: string;
            };
            main: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            thread_id: {
                type: string;
                description: string;
            };
            item_ref: {
                type: string;
                description: string;
            };
            x: {
                type: string;
                description?: never;
            };
            y: {
                type: string;
                description?: never;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            thread_id: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            thread_id: {
                type: string;
                description: string;
            };
            comment_id: {
                type: string;
                description: string;
            };
            body: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            main?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            text: {
                type: string;
                description: string;
            };
            title?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            name: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            color: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            mark: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            other_actor_id: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            actor_id: {
                type: string;
                description: string;
            };
            name: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            actor_id: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            title: {
                type: string;
                description: string;
            };
            color: {
                type: string;
                description: string;
            };
            width: {
                type: string;
                description: string;
            };
            points: {
                type: string;
                description: string;
                items: {
                    type: string;
                    properties: {
                        x: {
                            type: string;
                        };
                        y: {
                            type: string;
                        };
                    };
                    required: string[];
                };
            };
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            emoji: {
                type: string;
                description: string;
            };
            on: {
                type: string;
                description: string;
            };
            at_x: {
                type: string;
                description: string;
            };
            at_y: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_refs: {
                type: string;
                description: string;
                items: {
                    type: string;
                };
            };
            by_x: {
                type: string;
                description: string;
            };
            by_y: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_refs: {
                type: string;
                description: string;
                items: {
                    type: string;
                };
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            version_ref: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            x: {
                type: string;
                description: string;
            };
            y: {
                type: string;
                description: string;
            };
            zoom: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            canvas_ref: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            canvas_ref: {
                type: string;
                description: string;
            };
            title: {
                type: string;
                description: string;
            };
            description: {
                type: string;
                description: string;
            };
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: never[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            title: {
                type: string;
                description: string;
            };
            description: {
                type: string;
                description: string;
            };
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            item_ref: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required?: never;
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            text: {
                type: string;
                description: string;
            };
            tags: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            title?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            path?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            path: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            id?: never;
        };
        required?: never;
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            path: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            id?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            id: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            query?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            title?: never;
            text?: never;
            url?: never;
            kind?: never;
            x?: never;
            y?: never;
            item_ref?: never;
            description?: never;
            by_x?: never;
            by_y?: never;
            to_x?: never;
            to_y?: never;
            beside_ref?: never;
            side?: never;
            width?: never;
            height?: never;
            name?: never;
            args?: never;
            content?: never;
            filename?: never;
            mime?: never;
            body?: never;
            main?: never;
            thread_id?: never;
            comment_id?: never;
            color?: never;
            mark?: never;
            other_actor_id?: never;
            actor_id?: never;
            points?: never;
            emoji?: never;
            on?: never;
            at_x?: never;
            at_y?: never;
            item_refs?: never;
            version_ref?: never;
            zoom?: never;
            canvas_ref?: never;
            tags?: never;
            path?: never;
            id?: never;
        };
        required?: never;
    };
})[];
/**
 * **The voices the provider offers**, spelled exactly as `voiceName` wants
 * them — read from Google's speech-generation reference on 21 Sep 2026, not
 * invented. Thirty of them, named after stars and moons.
 *
 * There is deliberately NO language or accent setting beside this: the docs
 * are explicit that these models "detect the input language automatically"
 * across ninety-odd languages, so speaking French gets French back. A picker
 * that appeared to set an accent and did nothing would be worse than its
 * absence.
 */
export declare const LIVE_VOICES: readonly ["Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat"];
export type LiveVoice = (typeof LIVE_VOICES)[number];
/** Is this one of the provider's voices? The guard a stored preference has to
 *  pass — a name left in a browser from an older build must not be sent. */
export declare function isLiveVoice(value: unknown): value is LiveVoice;
/** What the setup message is: the whole contract with the API in one object. */
export declare function liveSetup(model?: string, instructions?: {
    source: string;
    text: string;
} | null, rules?: string, 
/**
 * Which of `LIVE_VOICES` answers. Unset leaves the provider's default.
 *
 * **This is setup-time, which is why changing it reconnects.** The Live API
 * takes `speechConfig` in the setup frame and its guide documents no way to
 * change one mid-session, so a picker that appeared to switch voices on a
 * running socket would be lying. The caller stops and starts; the
 * transcript is React state and survives that untouched.
 */
voice?: string | null, 
/**
 * Gemini Live session resumption config (voice-agent phase 3): pass `{}` to
 * request resumption tokens from the server, or `{ handle }` when
 * reconnecting after a `goAway` / socket drop so conversation context
 * survives the ~10–15 minute connection limit.
 */
sessionResumption?: {
    handle?: string;
} | null, 
/**
 * The function declarations to advertise; unset means `LIVE_TOOLS`. An
 * empty list sends no `tools` field at all, so a session can be tool-free
 * the same way on every provider.
 */
tools?: readonly {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}[]): object;
/**
 * **What one item looks like to a live session.**
 *
 * `kind` is asked of the caller rather than derived here, because the two
 * callers already have it by different routes — the harness lists
 * `ListedItem`, which carries it, and the browser holds ordinary `Item`s and
 * calls `itemKind`. Making it required is what keeps the two surfaces from
 * quietly describing the same canvas differently.
 */
export interface SnapshotItem {
    id: string;
    title?: string;
    kind: string;
    x: number;
    y: number;
    width: number;
    height: number;
    /** The group this sits in, when it sits in one. */
    containerId?: string;
    /**
     * The item's own property bag, from which a COLOUR is derived here rather
     * than by the caller — the opposite choice to `kind` a few lines up, and
     * for the opposite reason. The two callers reach `kind` by different routes
     * and so must each say it; they reach `properties` by the same route (both
     * hold an `Item`), so deriving the word once in `itemColour` is what stops
     * the browser and the harness quietly disagreeing about what "red" means.
     */
    properties?: Record<string, string>;
    /**
     * **Whether the person has this one picked out right now.**
     *
     * The session could already `selection_set` and `selection_clear` and had
     * no way to READ one, so "can you see what I've selected?" was a question
     * it could only guess at — and guessing is what it did. The selection is
     * the cheapest thing a person does to say "this one", and it was the one
     * fact the projection left out.
     *
     * Absent rather than false where a surface has no selection to report: a
     * standing agent has no viewport and no pointer, and `false` from it would
     * claim nothing is selected rather than that it cannot tell.
     */
    selected?: boolean;
}
/**
 * **How many items a session is told about.**
 *
 * A canvas has no upper bound and a system instruction does; at roughly
 * fourteen tokens a row this is about eight hundred, which is a reasonable
 * share of a message that also carries the rules and the project's own
 * instructions. What is left out is DISCLOSED rather than dropped silently,
 * for the reason the inherited recap discloses its omissions: a bounded list
 * that admits its bound can be asked about, and one that does not is a model
 * confidently talking about a canvas it was shown a third of.
 */
export declare const SNAPSHOT_ITEM_CAP = 60;
/**
 * **The canvas facts a live session is handed, in the one wording** — the
 * standing harness's instruction builder and the browser dialog both send
 * it, so the ids the model echoes are described the same way on both
 * surfaces. The ids are authoritative and are what a tool call must echo;
 * the titles are what a person reads.
 *
 * ## Why this carries geometry (#337)
 *
 * It used to be a title and an id per item, and that made a whole class of
 * ordinary sentence impossible rather than merely hard: *"move the red one
 * next to the blue one"* cannot be attempted by any model, however good, when
 * nothing it was shown says where anything is. `move_item` takes pixels, so
 * **"next to" is arithmetic the model can only do if it is given the
 * operands.**
 *
 * So each row carries what the sentence needs — the kind, the size, the
 * corner, and the group it is in — and the header states the coordinate
 * convention, because a model that assumes y grows upward will place things
 * below when it meant above and no test of ours would catch it.
 *
 * ## Colour, and the sentence that has to go with it (#337)
 *
 * A row carries a colour WHEN THE CANVAS KNOWS ONE and says nothing when it
 * does not. `Item` has no colour field, so "knows one" means a note's paper,
 * an area's tint, or a drawing's ink — `itemColour` in core is the whole of
 * it, and it answers `null` rather than guessing from a title.
 *
 * Which makes the header sentence load-bearing rather than decoration. A
 * model shown `red` on one row and nothing on the others will conclude the
 * others are NOT red — an absence reads as a negative unless something says
 * otherwise, and here the absence means *unknown*, which is the common case:
 * a screenshot that is obviously red to the person in the room is silent to
 * the data model. So the header says so, in one sentence, and a test holds
 * that sentence there.
 *
 * ## The order, and why it is not the viewport
 *
 * Reading order — top to bottom, then left to right, ties by id, the sort
 * `memory.ts` and `area.ts` already use — and NOT what the person is looking
 * at. A viewport is a fact the browser has and the standing harness does not,
 * so ordering by it would fork the one wording this function exists to keep.
 * A deterministic order is also a testable one.
 */
/**
 * **The commands this canvas offers, named WITH their usage** — so a planning
 * voice can compose the right command rather than describe one, and run it
 * with `run_command`.
 *
 * The list is the CALLER's. The browser dialog hands in the composer's own —
 * the built-ins, the home's commands and every loaded module's — because the
 * compiled built-ins alone (the default, and all this used to read) left out
 * `/wire`: a person asked for it by name and the model, never having heard of
 * it, tried to enrol an agent instead.
 */
export declare function commandsBrief(commands?: readonly Pick<CommandMetadata, "name" | "usage" | "description">[]): string;
export declare function canvasSnapshotText(items: SnapshotItem[], threads: {
    id: string;
    comments: unknown[];
}[], cap?: number): string;
/** A tool call, as a plan: the same vocabulary the typed grammar produces, so
 * a spoken `move` and a typed one are one implementation. */
export declare function planForCall(name: string, args: Record<string, unknown>): {
    plans: PlannedOp[];
    what?: string;
};
/**
 * **What was minted, in words — never what it turned out to do.**
 *
 * Paul's log showed an `update_item` that changed a description logged as
 * "renamed": the label had been written by the tool's author rather than read
 * off the operation, and the operation is the only thing that knows. These
 * are action phrases because the outcome is not known yet — the daemon's
 * answer is what says the change landed, and it replaces this wording rather
 * than sitting behind it.
 */
export declare function describeMintedOp(op: {
    type: string;
    [key: string]: unknown;
}, targetName?: string): string;
