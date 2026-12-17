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

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DISMISSED_NOTICE_KEY,
  dismissNoticeBanner,
  homeNoticeBanner,
  isNoticeBannerDismissed,
} from "../src/lib/faces.ts";

afterEach(() => {
  delete document.documentElement.dataset.notice;
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("homeNoticeBanner", () => {
  it("returns null when data-notice is absent or whitespace-only", () => {
    expect(homeNoticeBanner()).toBeNull();
    document.documentElement.dataset.notice = "   ";
    expect(homeNoticeBanner()).toBeNull();
  });

  it("returns trimmed plain-text banner from documentElement.dataset.notice", () => {
    document.documentElement.dataset.notice = "  Retention notice text  ";
    expect(homeNoticeBanner()).toBe("Retention notice text");
  });
});

describe("notice banner dismissal", () => {
  it("persists dismissal for the exact trimmed notice text and re-shows on change", () => {
    expect(isNoticeBannerDismissed("Retention notice v1")).toBe(false);

    dismissNoticeBanner("  Retention notice v1  ");
    expect(localStorage.getItem(DISMISSED_NOTICE_KEY)).toBe("Retention notice v1");
    expect(isNoticeBannerDismissed("Retention notice v1")).toBe(true);
    expect(isNoticeBannerDismissed("  Retention notice v1 ")).toBe(true);
    expect(isNoticeBannerDismissed("Retention notice v2")).toBe(false);
  });

  it("fails closed to not-dismissed and does not throw when localStorage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(() => dismissNoticeBanner("Retention notice v1")).not.toThrow();
    expect(isNoticeBannerDismissed("Retention notice v1")).toBe(false);
  });
});
