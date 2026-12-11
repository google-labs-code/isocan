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

import { describe, expect, it } from "vitest";
import { priceTurn, type TokenCharge } from "../src/rates.ts";

/**
 * **Standard list price for a token line** (critique phase 1). The numbers
 * are the flagship row read 2026-12-08: gpt-6-astra is $10 / $1 / $12.50
 * (30-minute write) / $50 per million, and a write is billed at the
 * 12-hour rate, twice that column.
 */

const line = (over: Partial<TokenCharge> & { model: string }): TokenCharge => ({
  inputTokens: 0,
  cachedReadTokens: 0,
  cachedWriteTokens: 0,
  outputTokens: 0,
  ...over,
});

describe("priceTurn", () => {
  it("prices gpt-6-astra at the standard list, writes at the 12-hour rate", () => {
    const million = 1_000_000;
    expect(priceTurn([line({ model: "gpt-6-astra", inputTokens: million })])).toBe(10);
    expect(priceTurn([line({ model: "gpt-6-astra", cachedReadTokens: million })])).toBe(1);
    expect(priceTurn([line({ model: "gpt-6-astra", outputTokens: million })])).toBe(50);
    expect(priceTurn([line({ model: "gpt-6-astra", cachedWriteTokens: million })])).toBe(25);
    // 10_000 output tokens is the critic's $0.40 cap plus $0.10.
    expect(priceTurn([line({ model: "gpt-6-astra", outputTokens: 10_000 })])).toBe(0.5);
  });

  it("matches a model id with a vendor prefix, a bracket, or a date suffix", () => {
    const fresh = line({ model: "gpt-6-astra", inputTokens: 1_000_000 });
    expect(priceTurn([{ ...fresh, model: "OpenAI/gpt-6-astra" }])).toBe(10);
    expect(priceTurn([{ ...fresh, model: "gpt-6-astra[high]" }])).toBe(10);
    expect(priceTurn([{ ...fresh, model: "gpt-6-astra-2026-12-08" }])).toBe(10);
  });

  it("is null for an unknown model, a missing rate that was used, or any unpriceable line", () => {
    expect(priceTurn([line({ model: "not-a-model", inputTokens: 1_000_000 })])).toBeNull();
    expect(priceTurn([])).toBeNull();
    expect(priceTurn([line({ model: "gpt-6-astra", inputTokens: -1 })])).toBeNull();
    // gpt-5.5 has no write rate. A write cannot be invented; zero writes can.
    expect(priceTurn([line({ model: "gpt-5.5", cachedWriteTokens: 10 })])).toBeNull();
    expect(priceTurn([line({ model: "gpt-5.5", inputTokens: 1_000_000 })])).toBe(5);
    // gpt-5.5-pro has no cached-read rate.
    expect(priceTurn([line({ model: "gpt-5.5-pro", cachedReadTokens: 10, outputTokens: 1_000_000 })])).toBeNull();
    expect(
      priceTurn([
        line({ model: "gpt-6-astra", outputTokens: 1_000_000 }),
        line({ model: "not-a-model", outputTokens: 1 }),
      ]),
    ).toBeNull();
  });

  it("sums a turn that names more than one model, and prices an all-zero line at zero", () => {
    expect(
      priceTurn([
        line({ model: "gpt-6-astra", outputTokens: 1_000_000 }),
        line({ model: "gpt-6-luna", outputTokens: 1_000_000 }),
      ]),
    ).toBe(50.5);
    expect(priceTurn([line({ model: "gpt-6-astra" })])).toBe(0);
  });
});
