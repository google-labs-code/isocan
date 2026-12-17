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

import vm from "node:vm";
import { describe, expect, it } from "vitest";
import type { CanvasContents, Item } from "../src/model.ts";
import { DECK_ROUTE, deckPath, deckUrl, modulePagePath, modulePageUrl } from "../src/address.ts";
import { deckFilename, deckHtml, deckPages } from "../src/deckexport.ts";

/**
 * **Taking a deck somewhere else.** The pages are the deck, in the deck's own
 * order; the self-contained file plays them and prints them one to a sheet;
 * the address both surfaces print from is one spelling.
 */
const at = "2026-09-04T10:00:00.000Z";
const actor = { id: "usr_a", name: "A" };
function item(id: string, x: number, y: number, mime = "text/html", extra: Partial<Item> = {}): Item {
  return {
    id,
    title: id,
    x,
    y,
    width: 800,
    height: 450,
    createdAt: at,
    updatedAt: at,
    createdBy: actor,
    updatedBy: actor,
    description: "",
    versions: [{ id: `ver_${id}`, blobHash: `hash_${id}`, mimeType: mime, filename: `${id}.html`, size: 1, createdAt: at, createdBy: actor }],
    currentVersionId: `ver_${id}`,
    properties: {},
    reactions: {},
    ...extra,
  } as Item;
}
const canvas = (items: Item[]): CanvasContents =>
  ({ items: Object.fromEntries(items.map((i) => [i.id, i])), threads: {}, edges: {} }) as unknown as CanvasContents;

describe("the pages", () => {
  it("are the marked slides in reading order, or everything when none are marked", () => {
    const a = item("a", 0, 0, "text/html", { properties: { slide: "1" } });
    const b = item("b", 900, 0, "text/html", { properties: { slide: "1" } });
    const c = item("c", 0, 600);
    expect(deckPages(canvas([c, b, a])).map((p) => p.id)).toEqual(["a", "b"]);
    expect(deckPages(canvas([c, item("d", 900, 600), item("e", 0, 0)])).map((p) => p.id)).toEqual(["e", "c", "d"]);
    expect(deckPages(canvas([a]))[0]).toMatchObject({ mimeType: "text/html", blobHash: "hash_a" });
  });
});

describe("the one file that plays the deck", () => {
  const html = deckHtml("Season planning", [
    { id: "a", title: "Rest & Play", mimeType: "text/html", blobHash: "h", html: '<h1 style="color:red">Rest & "Play"</h1>' },
    { id: "b", title: "Photo", mimeType: "image/png", blobHash: "h2", imageDataUrl: "data:image/png;base64,AAAA" },
    { id: "c", title: "Clip", mimeType: "video/mp4", blobHash: "h3" },
  ]);

  it("inlines every screen as a srcdoc frame with the attribute escaped, so a quote cannot end the slide", () => {
    expect(html).toContain('srcdoc="&lt;h1 style=&quot;color:red&quot;&gt;Rest &amp; &quot;Play&quot;&lt;/h1&gt;"'.replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
    expect(html).toContain('sandbox="allow-scripts"');
    expect((html.match(/<section class="slide"/g) ?? []).length).toBe(3);
  });

  it("shows an image as itself, and says what it cannot show rather than skipping it", () => {
    expect(html).toContain('<img src="data:image/png;base64,AAAA"');
    expect(html).toContain("video/mp4 — not something a deck can show");
  });

  it("flips with the keys the presenter uses, jumps on 1–8 and 9, and prints one slide to a landscape sheet", () => {
    expect(html).toContain('"ArrowRight", "ArrowDown", "PageDown"');
    expect(html).toContain('if (e.isComposing || e.key === "Process" || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;');
    expect(html).toContain('e.key.length === 1 && e.key >= "1" && e.key <= "9"');
    expect(html).toContain("if (d === 9) { if (slides.length > 0) show(slides.length - 1); }");
    expect(html).toContain("@page { size: 13.333in 7.5in; margin: 0; }");
    expect(html).toContain("break-after: page;");
    expect(html).toContain("<title>Season planning</title>");
  });

  it("runs exported keyboard navigation end to end for Space, Enter, Shift, Backspace, arrows, Home/End, 1–9, and N", () => {
    const scriptStart = html.lastIndexOf("<script>");
    const scriptEnd = html.indexOf("</script>", scriptStart);
    expect(scriptStart).toBeGreaterThan(-1);
    expect(scriptEnd).toBeGreaterThan(scriptStart);
    const script = html.slice(scriptStart + "<script>".length, scriptEnd);
    const slideNodes = Array.from({ length: 3 }, () => {
      const classes = new Set<string>();
      return {
        classes,
        classList: {
          toggle(name: string, force?: boolean) {
            if (force === undefined) {
              if (classes.has(name)) classes.delete(name);
              else classes.add(name);
            } else if (force) classes.add(name);
            else classes.delete(name);
          },
        },
      };
    });
    const counter = { textContent: "" };
    const bodyClasses = new Set<string>();
    const body = {
      classList: {
        toggle(name: string) {
          if (bodyClasses.has(name)) bodyClasses.delete(name);
          else bodyClasses.add(name);
        },
      },
    };
    const listeners = new Map<string, (e: unknown) => void>();
    const replaced: string[] = [];
    const context = {
      location: { hash: "" },
      history: { replaceState: (_s: unknown, _t: string, url: string) => replaced.push(url) },
      document: {
        body,
        querySelectorAll: (sel: string) => (sel === ".slide" ? slideNodes : []),
        getElementById: (id: string) => (id === "n" ? counter : null),
      },
      window: {
        addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
      },
    };
    vm.runInNewContext(script, context);
    const onKey = listeners.get("keydown")!;
    expect(onKey).toBeTypeOf("function");

    const press = (key: string, opts: { code?: string; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; repeat?: boolean; isComposing?: boolean; target?: unknown } = {}) => {
      let prevented = false;
      onKey({
        key,
        code: opts.code ?? "",
        shiftKey: opts.shiftKey ?? false,
        metaKey: opts.metaKey ?? false,
        ctrlKey: opts.ctrlKey ?? false,
        altKey: opts.altKey ?? false,
        repeat: opts.repeat ?? false,
        isComposing: opts.isComposing ?? false,
        target: opts.target ?? body,
        preventDefault: () => { prevented = true; },
      });
      return { prevented, slide: counter.textContent };
    };

    expect(counter.textContent).toBe("1");
    expect(press(" ", { code: "Space" })).toEqual({ prevented: true, slide: "2" });
    expect(press(" ", { code: "Space", repeat: true })).toEqual({ prevented: true, slide: "2" });
    expect(press("Enter")).toEqual({ prevented: true, slide: "3" });
    expect(press(" ", { code: "Space", shiftKey: true })).toEqual({ prevented: true, slide: "2" });
    expect(press("Enter", { shiftKey: true })).toEqual({ prevented: true, slide: "1" });
    expect(press("End")).toEqual({ prevented: true, slide: "3" });
    expect(press("Backspace")).toEqual({ prevented: true, slide: "2" });
    expect(press("Backspace", { repeat: true })).toEqual({ prevented: true, slide: "2" });
    expect(press("Home")).toEqual({ prevented: true, slide: "1" });
    expect(press("ArrowRight")).toEqual({ prevented: true, slide: "2" });
    expect(press("ArrowDown")).toEqual({ prevented: true, slide: "3" });
    expect(press("PageUp")).toEqual({ prevented: true, slide: "2" });
    expect(press("ArrowLeft")).toEqual({ prevented: true, slide: "1" });
    expect(press("PageDown")).toEqual({ prevented: true, slide: "2" });
    expect(press("ArrowUp")).toEqual({ prevented: true, slide: "1" });
    expect(press("9")).toEqual({ prevented: true, slide: "3" });
    expect(press("2")).toEqual({ prevented: true, slide: "2" });
    // Forward past last slide loops back to slide 1; back at slide 1 stays put.
    expect(press("End")).toEqual({ prevented: true, slide: "3" });
    expect(press(" ", { code: "Space" })).toEqual({ prevented: true, slide: "1" });
    expect(press("Backspace")).toEqual({ prevented: true, slide: "1" });
    expect(press(" ", { code: "Space", shiftKey: true })).toEqual({ prevented: true, slide: "1" });
    expect(press("ArrowLeft")).toEqual({ prevented: true, slide: "1" });
    expect(press("End")).toEqual({ prevented: true, slide: "3" });
    expect(press("ArrowRight")).toEqual({ prevented: true, slide: "1" });
    expect(press("2")).toEqual({ prevented: true, slide: "2" });
    // Typing in an input, contenteditable, IME composition, or Process/remapped keys yield.
    const input = { closest: (sel: string) => (sel.includes("input") ? {} : null) };
    const editable = { isContentEditable: true, closest: () => null };
    expect(press(" ", { code: "Space", target: input })).toEqual({ prevented: false, slide: "2" });
    expect(press(" ", { code: "Space", target: editable })).toEqual({ prevented: false, slide: "2" });
    expect(press("Enter", { isComposing: true })).toEqual({ prevented: false, slide: "2" });
    expect(press("Process", { code: "Space" })).toEqual({ prevented: false, slide: "2" });
    expect(press("x", { code: "Space" })).toEqual({ prevented: false, slide: "2" });
    // Mouse-clicked (non-:focus-visible) button still advances; keyboard-focused button keeps Space/Enter.
    const clickedButton = { closest: (sel: string) => (sel.includes("button") ? { matches: () => false } : null) };
    expect(press(" ", { code: "Space", target: clickedButton })).toEqual({ prevented: true, slide: "3" });
    expect(press("Enter", { target: clickedButton, shiftKey: true })).toEqual({ prevented: true, slide: "2" });
    const kbButton = { closest: (sel: string) => (sel.includes("button") ? { matches: (m: string) => m === ":focus-visible" } : null) };
    expect(press(" ", { code: "Space", target: kbButton })).toEqual({ prevented: false, slide: "2" });
    expect(press("Enter", { target: kbButton })).toEqual({ prevented: false, slide: "2" });
    // Shift on non-Space/Enter keys and Ctrl/Meta/Alt combos are left alone.
    expect(press("ArrowRight", { shiftKey: true })).toEqual({ prevented: false, slide: "2" });
    expect(press("Backspace", { shiftKey: true })).toEqual({ prevented: false, slide: "2" });
    expect(press("Home", { shiftKey: true })).toEqual({ prevented: false, slide: "2" });
    expect(press("End", { shiftKey: true })).toEqual({ prevented: false, slide: "2" });
    expect(press("1", { shiftKey: true })).toEqual({ prevented: false, slide: "2" });
    expect(press(" ", { metaKey: true })).toEqual({ prevented: false, slide: "2" });
    // N toggles speaker notes (ignored while typing and on repeat).
    expect(bodyClasses.has("notes")).toBe(false);
    press("n", { target: input });
    expect(bodyClasses.has("notes")).toBe(false);
    press("n");
    expect(bodyClasses.has("notes")).toBe(true);
    press("n", { repeat: true });
    expect(bodyClasses.has("notes")).toBe(true);
    press("N");
    expect(bodyClasses.has("notes")).toBe(false);
    expect(replaced.at(-1)).toBe("#2");

    // Empty deck renders safely with no crash on Space/End/Home.
    const emptyHtml = deckHtml("Empty", []);
    const es = emptyHtml.lastIndexOf("<script>");
    const ee = emptyHtml.indexOf("</script>", es);
    const emptyListeners = new Map<string, (e: unknown) => void>();
    vm.runInNewContext(emptyHtml.slice(es + "<script>".length, ee), {
      location: { hash: "" },
      history: { replaceState: () => {} },
      document: { body, querySelectorAll: () => [], getElementById: () => ({ textContent: "" }) },
      window: { addEventListener: (type: string, fn: (e: unknown) => void) => emptyListeners.set(type, fn) },
    });
    expect(() =>
      emptyListeners.get("keydown")!({ key: " ", code: "Space", shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, repeat: false, isComposing: false, target: body, preventDefault: () => {} }),
    ).not.toThrow();
  });

  it("names the file after the canvas", () => {
    expect(deckFilename("Season planning", "html")).toBe("season-planning.html");
    expect(deckFilename("  ", "pdf")).toBe("deck.pdf");
  });
});

describe("the deck's address", () => {
  it("is one spelling for the route, the path and the whole address", () => {
    expect(deckPath("prj_x")).toBe("/p/prj_x/deck");
    expect(modulePagePath("prj_x", "docs")).toBe("/p/prj_x/x/docs");
    expect(modulePageUrl("https://isocan.io", "prj_x", "docs")).toBe("https://isocan.io/p/prj_x/x/docs");
    expect(deckUrl("https://isocan.io/", "prj_x")).toBe("https://isocan.io/p/prj_x/deck");
    expect(DECK_ROUTE.endsWith("/deck")).toBe(true);
  });
});
