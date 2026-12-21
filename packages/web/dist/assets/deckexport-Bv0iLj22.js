import{bf as u,bX as p,bY as h,bZ as y}from"./index-BTJ3E4hH.js";import{n as m}from"./slidewrites-DZB6763m.js";function k(t,i){return u(t,i).flatMap(s=>{const o=c(s);if(!o)return[];const n=m(t,s.id),e=n?c(n):null;return[{id:s.id,title:s.title,mimeType:o.mimeType,blobHash:o.blobHash,...n&&e?{note:{id:n.id,blobHash:e.blobHash}}:{}}]})}function c(t){return t.versions.find(i=>i.id===t.currentVersionId)??t.versions[0]??null}function r(t){return t.replace(/&/g,"&amp;").replace(/"/g,"&quot;")}function a(t){return t.replace(/&/g,"&amp;").replace(/</g,"&lt;")}function v(t,i,s={}){const o=i.map((e,l)=>{const d=e.html!==void 0?`<iframe sandbox="allow-scripts" srcdoc="${r(e.html)}" title="${r(e.title)}"></iframe>`:e.imageDataUrl!==void 0?`<img src="${e.imageDataUrl}" alt="${r(e.title)}">`:`<div class="empty">${a(e.title)}<small>${a(e.mimeType)} — not something a deck can show</small></div>`,f=e.notes!==void 0&&e.notes.trim()!==""?`<aside class="notes">${a(e.notes)}</aside>`:"";return`<section class="slide" data-n="${l+1}" aria-label="${r(e.title)}"><div class="picture">${d}</div>${f}</section>`}).join(`
`),n=e=>`[${e.map(l=>JSON.stringify(l).replace(/</g,"\\u003c").replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029")).join(", ")}]`;return`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${a(t)}</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; color: #fff; font: 14px system-ui, sans-serif; }
  .slide { position: absolute; inset: 0; display: none; flex-direction: column; }
  .slide.current { display: flex; }
  .picture { flex: 1; min-height: 0; }
  .slide iframe, .slide img { width: 100%; height: 100%; border: 0; object-fit: contain; background: #fff; }
  .notes { display: none; flex: none; max-height: 38%; overflow: auto; padding: 14px 20px; white-space: pre-wrap;
           background: #111; color: #ddd; border-top: 1px solid #333; font-size: 16px; line-height: 1.5; }
  body.notes .notes { display: block; }
  .empty { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: #aaa; }
  .counter { position: fixed; right: 14px; bottom: 10px; opacity: 0.6; font-variant-numeric: tabular-nums; }
  @media print {
    @page { size: 13.333in 7.5in; margin: 0; }
    body { background: #fff; }
    .slide { position: static; display: flex; width: 100vw; height: 100vh; break-after: page; }
    body.notes .notes { display: block; max-height: 38%; background: #fff; color: #000; border-top: 1px solid #ccc; }
    .counter { display: none; }
  }
</style>
</head>
<body${s.withNotes?' class="notes"':""}>
${o}
<div class="counter"><span id="n">1</span> / ${i.length}</div>
<script>
  (function () {
    var slides = Array.prototype.slice.call(document.querySelectorAll(".slide"));
    var at = Math.max(0, Math.min(slides.length - 1, (parseInt(location.hash.slice(1), 10) || 1) - 1));
    function show(i) {
      at = Math.max(0, Math.min(slides.length - 1, i));
      slides.forEach(function (s, k) { s.classList.toggle("current", k === at); });
      document.getElementById("n").textContent = String(at + 1);
      history.replaceState(null, "", "#" + (at + 1));
    }
    function stepNext() {
      if (slides.length > 0) show(at + 1 >= slides.length ? 0 : at + 1);
    }
    var next = ${n(h)}, prev = ${n(y)};
    function typing(t) {
      if (!t || typeof t.closest !== "function") return false;
      return Boolean(t.isContentEditable || t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"));
    }
    function focusedControl(t) {
      if (!t || typeof t.closest !== "function") return false;
      var c = t.closest("button, a[href], summary, [role='button'], [role='link'], video[controls], audio[controls]");
      if (!c || typeof c.matches !== "function") return false;
      try { return c.matches(":focus-visible"); } catch (_) { return false; }
    }
    window.addEventListener("keydown", function (e) {
      if (e.isComposing || e.key === "Process" || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      var isSpace = e.key === " " || (e.code === "Space" && (e.key === "" || e.key === "Spacebar" || e.key === "Unidentified"));
      if (isSpace || e.key === "Enter") {
        if (focusedControl(e.target)) return;
        e.preventDefault();
        if (!e.repeat) { if (e.shiftKey) show(at - 1); else stepNext(); }
        return;
      }
      if (!e.shiftKey && e.key.length === 1 && e.key >= "1" && e.key <= "9") {
        e.preventDefault();
        if (e.repeat) return;
        var d = Number(e.key);
        if (d === 9) { if (slides.length > 0) show(slides.length - 1); }
        else if (d <= slides.length) show(d - 1);
        return;
      }
      if (!e.shiftKey && e.key === "Backspace") {
        e.preventDefault();
        if (!e.repeat) show(at - 1);
        return;
      }
      if (!e.shiftKey && next.indexOf(e.key) >= 0) { e.preventDefault(); stepNext(); }
      else if (!e.shiftKey && prev.indexOf(e.key) >= 0) { e.preventDefault(); show(at - 1); }
      else if (!e.shiftKey && e.key === "Home") { e.preventDefault(); if (!e.repeat) show(0); }
      else if (!e.shiftKey && e.key === "End") { e.preventDefault(); if (!e.repeat && slides.length > 0) show(slides.length - 1); }
      else if (e.key === "n" || e.key === "N") { if (!e.repeat) document.body.classList.toggle("notes"); }
    });
    window.addEventListener("click", function (e) { if (e.target === document.body) stepNext(); });
    show(at);
  })();
<\/script>
</body>
</html>
`}function x(t,i){return`${p(t)||"deck"}.${i}`}export{v as a,x as b,k as d};
