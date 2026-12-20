---
trigger: always_on
---

# Commit and Pull Request Attribution

- **Mechanical Commit Hook**: When `scripts/hooks/prepare-commit-msg` is installed (`npm run hooks`), commits made with `ANTIGRAVITY_AGENT=1` (or `true`) automatically receive `TAG=agy` and `CONV=$ANTIGRAVITY_CONVERSATION_ID` trailers at the bottom of the commit message (set `ISOCAN_NO_AUTO_TAG=1` or `NO_AUTO_TAG=1` to opt out). Because this repo's squash-merge commits use commit messages, keeping trailers on commits preserves attribution across merges.
- **Manual Fallback on Commits**: If the hook is not installed in your checkout, append `TAG=agy` (and `CONV=<conversation_id>` when a conversation/session ID such as `ANTIGRAVITY_CONVERSATION_ID` is present in the environment) on separate lines at the bottom of AI-authored commit messages.
- **Agent PR Attribution**: Whenever an AI agent creates or updates a GitHub PR description (`gh pr create`, `gh pr edit`, or REST `PATCH`), append `TAG=agy` (and `CONV=<conversation_id>` when available) on separate lines in a trailing tag block at the very bottom of the PR body, after all prose and checklists.
- **Preserve Existing Trailers**: Before updating an existing PR body (`gh pr edit` or REST `PATCH`), read the current body (`gh pr view <PR> --json body`) and preserve any existing bottom trailers (`BUG=`, `FIXED=`, `TAG=`, `CONV=`, `ORIGINAL_AUTHOR=`, `Co-authored-by:`).
- **Manual PRs Stay Untagged**: Keep `TAG=agy` examples inside HTML comments in `.github/PULL_REQUEST_TEMPLATE.md` so manual browser PRs remain untagged.
