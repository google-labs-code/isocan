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
 * **A token-only harness, priced** (critique phase 1). Codex reports a
 * turn's tokens and no dollars, so a budget written in dollars could not
 * see it. These are OpenAI's standard list prices, read 2026-12-08 from
 * <https://platform.openai.com/docs/pricing> — the same kind of figure
 * Claude's `total_cost_usd` is, not an invoice. A subscription does not
 * bill per turn; the narration says the number was priced from the tokens
 * the harness reported, at standard list price.
 *
 * The page also lists a 30-minute and a 12-hour cache-write column, and
 * on the flagships the 12-hour rate is twice the 30-minute one. The
 * harness sends one write count and does not say which, so a write is
 * priced at the 12-hour rate. That is the figure that does not let a
 * 12-hour write slip under the cap. A model with no write rate, or no
 * cached-read rate, is unpriceable when the turn actually used that
 * column — a zero of a missing column is fine, and a made-up rate is not.
 * One unpriceable line makes the whole turn unpriceable: a partial sum
 * would look like a complete bill.
 *
 * `inputTokens` is fresh input. `outputTokens` already includes reasoning,
 * so thought tokens are not added again.
 */
/** One model's tokens for a single turn. */
export interface TokenCharge {
    model: string;
    /** Fresh input: not cache reads, not cache writes. */
    inputTokens: number;
    cachedReadTokens: number;
    cachedWriteTokens: number;
    /** Already includes reasoning tokens. */
    outputTokens: number;
}
/** The id the table is keyed by: lower case, vendor prefix and a trailing
 *  `[…]` or `-YYYY-MM-DD` removed. Anything else does not match. */
export declare function modelKey(model: string): string;
/**
 * What the lines cost at standard list price, or null when any line cannot
 * be priced. An empty list is null — no tokens is not $0.
 */
export declare function priceTurn(lines: readonly TokenCharge[]): number | null;
