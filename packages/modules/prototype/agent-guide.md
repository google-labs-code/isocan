## Prototype

Build self-contained HTML screen prototypes (`quick` or `standard`), publish a
local workspace-confined HTML file, or delegate `app`-tier builds to a workbench
session.

- `isocan prototype build "<prompt>" [--tier quick|standard|app] [--json]` —
  generate a sandboxed HTML prototype item on the canvas.
- `isocan prototype publish <file> [--title "<title>"] [--item <item>] [--json]` —
  publish a local `.html`/`.htm` file inside the workspace as a sandboxed
  prototype screen (refuses in-place overwrites of multi-file workbench apps).
