# side-quest-mcp

An MCP server (Streamable HTTP) that turns a place, a time window, a budget, companions and a mood into one small real-world "side quest": a short mission, a nearby stage place from Kakao Map, a map link, cost/time estimates and XP.

Built for the 2026 Be My Agent contest (Kakao Agent Builder).

## Design

- **Deterministic.** The quest engine uses no language model. A seed from `location | date | minutes | budget | companions | mood | indoor | reroll` drives every choice, so the same request on the same date always returns the same quest. Pass `date` (`YYYY-MM-DD`, KST) to reproduce a result on another day.
- **Stateless.** No login and no database. Progress travels in signed strings:
  - `quest_id` (`SQ.…`) carries the quest conditions and type, signed with HMAC-SHA256. Rerolls and completions only need this ID.
  - Adventurer code (`AQ1.…`) carries XP, per-type counts and recently completed quests, also signed. Tampered strings are rejected.
- **Privacy.** Only a place keyword and coordinates are sent to the Kakao Local API. Logs never contain user input.
- **Resilient.** Results are cached per day, Kakao calls are capped per day (`KAKAO_DAILY_CAP`) with a 4 s timeout. If search fails or finds nothing, the quest falls back to a place-free type (Color Hunt, or Indoor when indoor-only).

## Tools

| Tool | Purpose |
|---|---|
| `get_quest_types` | Lists the 8 quest types and usage examples |
| `start_side_quest` | Creates a quest from conditions, or rerolls with `reroll_from: <quest_id>` |
| `complete_quest` | Completes a quest by `quest_id`, returns XP, level, new titles and a new adventurer code |
| `get_quest_log` | Shows level, XP, counts, titles and a suggested next type from an adventurer code |

Tool descriptions are written in Korean because the builder agent reads them to choose tools.

## Run locally

```bash
cp .env.example .env   # fill in KAKAO_REST_API_KEY and QUEST_SIGNING_SECRET
npm ci
npm test               # builds and runs the unit tests
set -a; . ./.env; set +a; npm start
curl -s localhost:8000/health
```

The MCP endpoint is `POST /mcp` (stateless, JSON responses).

## Deploy

The repository includes a `Dockerfile` (Node 22 Alpine, non-root user, port 8000). In Kakao Agent Builder register it under **Resources → MCP Server → Git source build**, set container port `8000`, and put `KAKAO_REST_API_KEY` and `QUEST_SIGNING_SECRET` in **Secrets**. Never commit `.env`.

## License

MIT
