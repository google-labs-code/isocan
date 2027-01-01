---
status: unverified
since: 2026-12-31
owed_since: 2026-09-13
never: "choosing a private Space from the native <select> popup by hand in a real browser when creating a canvas; hosted-sharing phase 2"
needs: "an unlocked desktop browser signed in to a hosted home (or local hosted-shaped daemon) with at least one private Space you own — five minutes"
---

# Hosted sharing — native Space selector gesture

**What you need:** a desktop browser on an unlocked machine, signed in to a
hosted home where your account owns at least one private Space, and five
minutes.

**Why this page exists.** Hosted-sharing phase 2 proved CLI creation, refusal
for non-owners, omission of the birth link, and browser submission via a DOM
`change` event. The native OS `<select>` popup gesture itself was never
exercised by a person (injected keys did not open the native menu, and the
follow-up attempt met a locked screen).

---

1. Open the home screen in a desktop browser while signed in as a Space owner.
2. Open the **New canvas** creation flow.
   **You should see** the Space selector defaulting to no space (personal/link
   birth) and listing the Space you own.
3. Click the native Space `<select>` control with the mouse (and repeat once
   with keyboard arrows + Return) to open the native OS popup and pick your
   private Space.
   **You should see** the Space name selected and the inherited-access note
   explaining that the canvas will live in that Space with no open birth link.
4. Submit to create the canvas.
   **You should see** the new canvas open inside that Space; opening **Share**
   shows Space membership rather than a public birth link.
5. Repeat with an account that has only editor (non-owner) access to a Space,
   or after lowering ownership, and verify the refusal keeps your typed title
   and selection intact.
6. Record the result in
   [`docs/projects/hosted-sharing/phases.md`](../projects/hosted-sharing/phases.md)
   and set this walk's front matter to `works` (or `broken` with an issue).
