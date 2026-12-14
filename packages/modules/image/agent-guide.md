## Image

Generate or edit images on the canvas with Nano Banana 3 (`gemini-nano-banana-3` default, OS1 ADR 0371).

- `isocan image "<prompt>" [--edit <item>] [--input <item[@vN]>] [--op <op>] [--size <1K|2K|4K|8K>] [--background <auto|opaque|transparent>] [--model <id>] [--json]` — generate
  a new image item, stack a new version on same-picture ops (`edit`, `reframe`, `upscale`, `erase`, `part_edit`, `move`), or place new stacked item(s) beside the source on different-picture ops (`restyle`, `layers`, `depth`, `cut_out`, `svg`). Multi-image responses land every output; `svg` outputs are sanitized through the allowlist SVG sanitizer.
- `isocan image generate "<prompt>" [...]` — explicit subcommand form of the same act.

MCP agents receive the same verb as `image_generate` (`{ prompt, editItem?, inputs?, op?, size?, background?, model?, idempotencyKey? }`).
