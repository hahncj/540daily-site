# Section agents and live top stories: feature plan

Status: **Step 1 built** (2026-12-10) on `feature/top-stories`: importance field, `topStories`, home page block, briefing wording removed. Steps 2–4 are proposed. Not deployed.

## Problem

One ChatGPT agent pulls the whole daily story prompt, researches every section, writes the briefing, and publishes. The job has grown too big, and the agent times out before it finishes.

## Decisions (owner, 2026-12-10)

1. **One scheduled agent per major section** (for example News, Sports), plus a **catch-all** agent for everything else. No "claim the next section" tool. When ChatGPT supports sub-agents, a parent agent can start the same section jobs with the same prompts.
2. **Not tied to once a day.** Sections can be refreshed during the day as often as the owner schedules them.
3. **Agents publish individual stories only.** The agent-written briefing report goes away.
4. The site shows a **live "Top stories" list at the top of the home page**, built from published stories every time the page loads. No AI is involved.
5. **Agents mark each story's importance;** the site sorts by importance, then newest.

## Design summary

| Piece | Choice |
| --- | --- |
| Section prompts | Shared rules + one prompt per section + a catch-all, stored on the site, edited on `/owner` |
| Agent read | `get_daily_story_prompt` takes an optional `section` (MCP and HTTP, same `runOperation`) |
| Run tracking | Per-section "last run" time that agents read at the start and set at the end |
| Importance | New optional publication field `importance`: `high` or `normal` (default) |
| Top stories | `publications.topStories()`, shown above the home page panels |
| Briefing | Retired; agents stop publishing it |
| In-app AI | **None** |

## 1. Section prompts

- **Shared rules** (today's `daily_story` text, trimmed): style, sourcing, `externalId` rules, the importance rule, and "search before you publish".
- **Section prompts:** each has a slug (`news`, `sports`, ...), a name, its own instructions, and the **categories it owns**. A category belongs to at most one section.
- **Catch-all:** one special section with no owned categories. Its prompt automatically gets a "skip these categories" list built from the other sections, so adding a section updates the catch-all with no extra step.
- **Storage (Proposed):** a `prompt_sections` table (slug, name, owned categories, sort order, catch-all flag). Section text uses the existing `agent_prompt_revisions` table under keys like `section:sports`, so it gets the same history and restore. Migration only adds tables and columns.
- **Agent read:** `get_daily_story_prompt({ section })` returns the shared rules plus that section's text in one message. Without `section`, it lists the sections and how to call each one, so a parent agent can fan out later. HTTP: `GET /api/v1/prompts/daily-story?section=sports`. The MCP prompt `daily_story` gets the same `section` argument.
- **Owner screen:** the `#daily-prompt` section of `/owner` grows a list of sections: add, rename, choose categories, edit text, history, restore. Who can read and write stays the same: any active member's agent reads; only the owner writes.

## 2. Refreshing during the day

Mostly prompt rules, not code:

- **Story-based `externalId`s** (for example `sports-world-series-game-7`), not date-based. A later run that finds the same story then updates it instead of creating a near-duplicate.
- **Follow-up news** goes through `update_publication` (already exists, keeps revisions).
- **Last run per section:** two small agent operations, `get_section_status` and `record_section_run({ section, coveredUntil })`, store when each section last finished and how far its research reached. The next run covers only what's new since then. This also fills the old gap in `DAILY_STORY_PROMPT_PLAN.md` (no place for the "last successful research cutoff"). Editor or owner agents only; readers' agents stay read-only.

## 3. Importance

- New optional field `importance` on create and update: `high` | `normal`, default `normal`. Migration adds one column with a default, so existing rows need no backfill.
- It is part of the publication snapshot, so a change appends a revision like any other field.
- Editors can set it in the editor form.
- Shared rules tell agents what counts as `high` (for example: major breaking news, or something that affects the reader directly) and to use it sparingly.

## 4. Top stories on the home page

- `publications.topStories({ windowHours, limit: 8, perCategory: 2 })`: published stories inside the home page's timeframe, `high` first, then newest, at most 2 per category so one section can't fill the list. Published items only, so unpublished stories drop out at once.
- Shown above the category panels: title (link), category, time, and the story's `summary` cut to about two lines (summaries can be up to 1,000 characters).
- Uses the same timeframe and interest filter as the panels below it. Visitors get 24 hours.
- Hidden when nothing qualifies, so an empty block never shows.
- **"Refreshes on publish":** it is built on every page load, so a new or updated story shows up on the next load. Signed-in pages are never cached. Anonymous home pages follow whatever cache time they have today.

## 5. Retire the briefing

- Remove the "A daily briefing is a report tagged 'briefing'" wording from the publication schema description and the MCP instructions.
- The owner removes the briefing steps from the prompt text. Old briefing reports stay published as normal reports unless an editor unpublishes them.

## 6. ChatGPT setup (owner, after deploy)

One scheduled ChatGPT task per section, each with a short instruction:

> Call `get_daily_story_prompt` with section `sports` and follow it.

- Schedule each as often as needed (sports every few hours, local news twice a day, etc.).
- Run the **catch-all last** in each round, to reduce overlap.
- Works over the MCP connector or the HTTP API with an API key (Custom GPT Action). Both return the same data.
- **Not yet confirmed:** ChatGPT's time limit per run, whether scheduled tasks on the owner's plan can use custom MCP connectors, and how many scheduled tasks are allowed. Test with two small scheduled tasks before relying on it.

**Stopgap before this is built:** schedule several ChatGPT tasks that each call today's `get_daily_story_prompt` with "cover only these sections: ..." added to the task instruction.

## 7. Tests

- Core: section CRUD and history; catch-all skip list follows section changes; a category can't belong to two sections; `record_section_run` refused for reader agents; importance default and revisions; `topStories` ordering, per-category cap, window, interest filter, unpublished excluded.
- MCP and HTTP return identical bodies for `get_daily_story_prompt` with and without `section`, and for the run-status operations.
- `tests/server/d1-batch.test.ts`: new multi-step writes.
- Playwright: Top stories shows above the panels, hides when empty, drops an unpublished story; owner edits a section.

## 8. Build order

1. Importance field + `topStories` + home page block (useful on its own right away).
2. Section prompts: storage, owner screen, `section` parameter.
3. Section run status operations.
4. Retire briefing wording; update `API_AND_MCP_CONTRACT.md`, `OPERATING_GUIDE.md`, `DATA_AND_STORAGE.md`, `AGENTS.md`.
5. `npm run check` and `npm run test:e2e`.

Deploying migrations (`db:migrate:remote`) needs the owner's explicit go-ahead.

## Open questions

- Which sections to start with, and which categories each owns.
- Exact Top stories size (8 proposed) and per-category cap (2 proposed).
