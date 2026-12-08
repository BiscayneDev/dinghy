# Dinghy — CLAUDE.md

Dinghy is an AI first mate that lives in iMessage. It is a Shipyard product (sibling of Dock and Shipyard Inference), formerly named "Dock". Repo: `~/dinghy` (GitHub `BiscayneDev/dinghy`). Production: `https://getdinghy.sh` — push to `main` deploys (vercel.json in-repo).

The canonical source of truth is the `dinghy-development` skill. This file is the short list of things an outside coding agent (Claude Code, Codex, OpenCode) gets wrong.

## Non-negotiables

- **Single channel: iMessage.** All agent logic lives under `src/lib/spectrum/` and the front door is `src/app/api/spectrum/webhook`. Do not add another channel.
- **No new web surfaces.** The web tier is deliberately thin (landing, sign-in, onboarding/connect, profile, admin). A feature that needs a UI belongs in the chat thread or a generated `create_file` page (`/p/[token]`), never a dashboard, settings panel, or feature editor. Do not reintroduce legacy Telegram, Recipes, `/dashboard`, or `/harbor` code.
- **Do not rename the product or touch its voice.** Dinghy's persona and tone are fixed; a feature never changes how it sounds. Persona edits happen only when the user asks in that request.
- **Canonical domain is `getdinghy.sh`.** Never `*.vercel.app` in user-facing copy, webhooks, or links (`www.getdinghy.sh` for web).
- **Dinghy must run standalone.** No Dinghy feature may require a Dock home node or a Mac being online. Dock pairing is an optional add-on (`src/lib/dock/`, `dispatch_dock_chief`).
- **Wrong database is the classic bug.** Dinghy's Supabase project is `lrucvslmyrowrfenytes` ("Shipyard-dock"). Dock's is a different project. Foreign keys point at `public.users`, never `auth.users`.

## Build gate (all must pass before push)

```bash
npm test          # vitest run — not node --test (that is Dock's harness)
npx tsc --noEmit
npm run build
```

## Learning rule

When a user correction, retry, or complaint reveals a durable rule, encode it mechanically rather than in prose:

- Runtime complaints already flow through `src/lib/feedback/` (`classifyComplaint` → `dinghy_feedback_flags` → curator lessons). Extend `LESSON_LIBRARY` there instead of adding a new ad-hoc note.
- Dev-time footguns and corrections belong in the `dinghy-development` skill before the turn ends — not in this file, and not only in the chat transcript.
