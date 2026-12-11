# side-quest-mcp — 오늘의 사이드 퀘스트 / Today's Side Quest

[한국어](#한국어) · [English](#english)

---

## 한국어

위치·시간·예산·동행·기분을 말하면, 지금 바로 할 수 있는 작은 행동 미션(사이드 퀘스트) 하나를 만들어 주는 MCP 서버입니다. 미션 단계, 카카오맵에서 찾은 근처 무대 장소와 링크, 예상 시간·비용, 보상 XP를 돌려줍니다.

2026 비 마이 에이전트 공모전(카카오 에이전트 빌더) 출품작입니다.

### 설계

- **같은 입력, 같은 결과:** 퀘스트 엔진에는 언어 모델이 없습니다. `위치 | 날짜 | 시간 | 예산 | 동행 | 기분 | 실내 | 다시뽑기 번호`로 만든 시드가 모든 선택을 정하므로, 같은 날 같은 조건이면 항상 같은 퀘스트가 나옵니다. `date`(`YYYY-MM-DD`, 한국 시간)를 넣으면 다른 날에도 같은 결과를 재현할 수 있습니다.
- **로그인·DB 없음:** 진행 상황은 서명된 문자열에 담깁니다. `quest_id`(`SQ.…`)는 퀘스트 조건과 종류를, 모험가 코드(`AQ1.…`)는 XP·종류별 횟수·최근 완료 퀘스트를 담고 HMAC-SHA256으로 서명합니다. 바꾼 문자열은 거부합니다.
- **개인정보:** 카카오 로컬 API로 나가는 값은 장소 검색어와 좌표뿐입니다. 로그에 사용자 입력을 남기지 않습니다.
- **장애 대비:** 하루 단위 캐시, 하루 호출 상한(`KAKAO_DAILY_CAP`), 4초 타임아웃, 분당 요청 제한을 둡니다. 장소 검색이 실패하거나 결과가 없으면 장소 없이 할 수 있는 퀘스트(컬러 헌트, 실내만이면 실내 퀘스트)로 바꿉니다.

### 도구

| 도구 | 하는 일 |
|---|---|
| `get_quest_types` | 퀘스트 종류 8가지와 사용 예시 안내 |
| `start_side_quest` | 조건으로 퀘스트 생성, `reroll_from: <quest_id>`로 다시 뽑기(직전과 다른 종류) |
| `complete_quest` | `quest_id`로 완료 보고 → XP, 레벨, 새 칭호, 새 모험가 코드 |
| `get_quest_log` | 모험가 코드로 레벨, XP, 종류별 횟수, 칭호, 다음 추천 종류 조회 |

도구 설명은 빌더 에이전트가 읽고 도구를 고르므로 한국어로 적었습니다.

### 로컬 실행

```bash
cp .env.example .env   # KAKAO_REST_API_KEY, QUEST_SIGNING_SECRET 입력
npm ci
npm test               # 빌드 후 단위 테스트
set -a; . ./.env; set +a; npm start
curl -s localhost:8000/health
```

MCP 엔드포인트는 `POST /mcp`입니다(세션 없음, JSON 응답).

### 배포

`Dockerfile`(Node 22 Alpine, 일반 사용자 실행, 포트 8000)이 들어 있습니다. 카카오 에이전트 빌더의 **리소스 → MCP Server → Git 소스 빌드**로 등록하고, 컨테이너 포트 `8000`, **시크릿**에 `KAKAO_REST_API_KEY`와 `QUEST_SIGNING_SECRET`을 넣습니다. `.env`는 절대 커밋하지 않습니다.

### 라이선스

MIT

---

## English

An MCP server (Streamable HTTP) that turns a place, a time window, a budget, companions and a mood into one small real-world "side quest": a short mission, a nearby stage place from Kakao Map with a map link, cost/time estimates and XP.

Built for the 2026 Be My Agent contest (Kakao Agent Builder).

### Design

- **Deterministic:** The quest engine uses no language model. A seed from `location | date | minutes | budget | companions | mood | indoor | reroll` drives every choice, so the same request on the same date always returns the same quest. Pass `date` (`YYYY-MM-DD`, KST) to reproduce a result on another day.
- **Stateless:** Progress travels in signed strings. `quest_id` (`SQ.…`) carries the quest conditions and type; the adventurer code (`AQ1.…`) carries XP, per-type counts and recently completed quests. Both are signed with HMAC-SHA256, and tampered strings are rejected.
- **Privacy:** Only a place keyword and coordinates are sent to the Kakao Local API. Logs never contain user input.
- **Resilient:** Per-day cache, daily Kakao call cap (`KAKAO_DAILY_CAP`), 4 s timeout and a per-minute request limit. If search fails or finds nothing, the quest falls back to a place-free type (Color Hunt, or Indoor when indoor-only).

### Tools

| Tool | Purpose |
|---|---|
| `get_quest_types` | Lists the 8 quest types and usage examples |
| `start_side_quest` | Creates a quest from conditions, or rerolls with `reroll_from: <quest_id>` (always a different type) |
| `complete_quest` | Completes a quest by `quest_id` and returns XP, level, new titles and a new adventurer code |
| `get_quest_log` | Shows level, XP, per-type counts, titles and a suggested next type from an adventurer code |

Tool descriptions are in Korean because the builder agent reads them to choose tools.

### Run locally

```bash
cp .env.example .env   # fill in KAKAO_REST_API_KEY and QUEST_SIGNING_SECRET
npm ci
npm test               # builds and runs the unit tests
set -a; . ./.env; set +a; npm start
curl -s localhost:8000/health
```

The MCP endpoint is `POST /mcp` (stateless, JSON responses).

### Deploy

The repository includes a `Dockerfile` (Node 22 Alpine, non-root user, port 8000). In Kakao Agent Builder register it under **Resources → MCP Server → Git source build**, set container port `8000`, and put `KAKAO_REST_API_KEY` and `QUEST_SIGNING_SECRET` in **Secrets**. Never commit `.env`.

### License

MIT
