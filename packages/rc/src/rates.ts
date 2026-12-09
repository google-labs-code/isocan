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

/** Dollars per million tokens. `cached` and `write30m` are null where the
 *  page has no rate (`-`). Writes are billed at twice `write30m`. */
interface TokenRate {
  input: number;
  cached: number | null;
  write30m: number | null;
  output: number;
}

const rate = (input: number, cached: number | null, write30m: number | null, output: number): TokenRate => ({
  input,
  cached,
  write30m,
  output,
});

/** Standard tier only. A config that names no speed is this table. */
const RATES: Record<string, TokenRate> = {
  "gpt-6.2-astra": rate(8, 0.4, 10, 40),
  "gpt-6.2-sol": rate(2, 0.1, 2.5, 10),
  "gpt-6-astra": rate(10, 1, 12.5, 50),
  "gpt-6.1-sol": rate(2, 0.1, 2.5, 10),
  "gpt-6.1-terra": rate(1, 0.05, 1.25, 5),
  "gpt-6-luna": rate(0.1, 0.01, 0.125, 0.5),
  "gpt-6-sol": rate(2, 0.2, 2.5, 10),
  "gpt-5.6-sol": rate(5, 0.5, 6.25, 30),
  "gpt-5.6-terra": rate(2, 0.2, 2.5, 12),
  "gpt-5.6-luna": rate(0.2, 0.02, 0.25, 1.2),
  "gpt-5.5": rate(5, 0.5, null, 30),
  "gpt-5.5-pro": rate(30, null, null, 180),
  "gpt-5.4": rate(2.5, 0.25, null, 15),
  "gpt-5.4-pro": rate(30, null, null, 180),
  "gpt-5.4-mini": rate(0.75, 0.075, null, 4.5),
  "gpt-5.4-nano": rate(0.2, 0.02, null, 1.25),
  "gpt-5.2": rate(1.75, 0.175, null, 14),
  "gpt-5.2-pro": rate(21, null, null, 168),
  "gpt-5.1": rate(1.25, 0.125, null, 10),
  "gpt-5": rate(1.25, 0.125, null, 10),
  "gpt-5-mini": rate(0.25, 0.025, null, 2),
  "gpt-5-nano": rate(0.05, 0.005, null, 0.4),
  "gpt-5-pro": rate(15, null, null, 120),
  "gpt-4.1": rate(2, 0.5, null, 8),
  "gpt-4.1-mini": rate(0.4, 0.1, null, 1.6),
  "gpt-4o": rate(2.5, 1.25, null, 10),
  "gpt-4o-mini": rate(0.15, 0.075, null, 0.6),
  "o3-pro": rate(20, null, null, 80),
  "o3": rate(2, 0.5, null, 8),
};

/** The id the table is keyed by: lower case, vendor prefix and a trailing
 *  `[…]` or `-YYYY-MM-DD` removed. Anything else does not match. */
export function modelKey(model: string): string {
  let id = model.trim().toLowerCase().replace(/\[.*?]$/, "");
  const slash = id.lastIndexOf("/");
  if (slash >= 0) id = id.slice(slash + 1);
  return id.replace(/-\d{4}-\d{2}-\d{2}$/, "");
}

const countable = (n: number): boolean => typeof n === "number" && Number.isFinite(n) && n >= 0;

function priceLine(line: TokenCharge): number | null {
  const priced = RATES[modelKey(line.model)];
  if (!priced) return null;
  const { inputTokens, cachedReadTokens, cachedWriteTokens, outputTokens } = line;
  if (!countable(inputTokens) || !countable(cachedReadTokens) || !countable(cachedWriteTokens) || !countable(outputTokens)) return null;
  if (cachedReadTokens > 0 && priced.cached === null) return null;
  if (cachedWriteTokens > 0 && priced.write30m === null) return null;
  const cached = priced.cached ?? 0;
  const write = priced.write30m === null ? 0 : priced.write30m * 2;
  return (inputTokens * priced.input + cachedReadTokens * cached + cachedWriteTokens * write + outputTokens * priced.output) / 1_000_000;
}

/**
 * What the lines cost at standard list price, or null when any line cannot
 * be priced. An empty list is null — no tokens is not $0.
 */
export function priceTurn(lines: readonly TokenCharge[]): number | null {
  if (lines.length === 0) return null;
  let total = 0;
  for (const line of lines) {
    const priced = priceLine(line);
    if (priced === null) return null;
    total += priced;
  }
  return total;
}
