// MCP tool definitions. Descriptions are in Korean because the builder agent reads them to pick tools.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { COMPANIONS, MOODS, QUEST_TYPES } from "./questTypes.js";
import type { Companion, Mood, QuestTypeCode } from "./questTypes.js";
import type { QuestConditions } from "./codes.js";
import type { Quest, QuestEngine } from "./engine.js";

const DEFAULTS = { minutes: 60, budgetWon: 10000, companions: "혼자" as Companion, mood: "새로움" as Mood };

export function todayKst(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export function isValidDate(s: string): boolean {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function cleanLocation(raw: string): string {
  const clean = raw.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return Array.from(clean).slice(0, 40).join("").trim();
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

// Models sometimes send numbers or booleans as strings; accept both.
const num = () =>
  z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[,원분\s]/g, "")) : v), z.number().finite());
const bool = () =>
  z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());

function text(s: string) {
  return { content: [{ type: "text" as const, text: s }] };
}

function won(n: number): string {
  return `${n.toLocaleString("ko-KR")}원`;
}

export function formatQuest(q: Quest, assumed: string[]): string {
  const c = q.conditions;
  const lines = [
    `${q.type.emoji} [${q.type.name}] ${q.title}`,
    "",
    "미션:",
    ...q.steps.map((s, i) => `${i + 1}. ${s}`),
    `완료 조건: ${q.doneWhen}`,
  ];
  if (q.stage) {
    const dist = q.stage.isStartPoint ? "출발 지점" : q.stage.distanceM !== null ? `출발 지점에서 약 ${q.stage.distanceM}m` : "출발 지점 근처";
    lines.push(`무대: ${q.stage.name} (${q.stage.address}, ${dist})`, `카카오맵: ${q.stage.mapUrl}`);
  }
  lines.push(
    `예상: ${q.minutes}분 이내, ${won(q.costWon)} 이내 · 보상 ${q.xp} XP`,
    `조건: ${c.location} · ${c.date} · ${c.minutes}분 · 예산 ${won(c.budgetWon)} · ${c.companions} · ${c.mood}${c.indoorOnly ? " · 실내만" : ""} · 다시뽑기 ${c.reroll}번`,
  );
  if (assumed.length) lines.push(`가정한 값(말하지 않아서 기본값 사용): ${assumed.join(", ")}`);
  for (const n of q.notes) lines.push(`안내: ${n}`);
  lines.push(
    `quest_id: ${q.questId}`,
    "(다시 뽑기는 start_side_quest의 reroll_from에, 완료 보고는 complete_quest에 이 quest_id를 그대로 넣으세요.)",
  );
  return lines.join("\n");
}

export function registerTools(server: McpServer, engine: QuestEngine): void {
  server.registerTool(
    "get_quest_types",
    {
      title: "퀘스트 종류 안내",
      description:
        "사이드 퀘스트 종류 8가지와 사용 예시를 알려 준다. 사용자가 '무슨 퀘스트가 있어?', '사용법 알려 줘', '어떻게 써?'처럼 종류나 사용법을 물을 때 사용한다. 입력 없음.",
      inputSchema: {},
    },
    async () => {
      const lines = [
        "오늘의 사이드 퀘스트 종류 (8가지)",
        ...QUEST_TYPES.map((t) => `${t.emoji} ${t.name}: ${t.summary} 예) ${t.example} (보상 ${t.xp} XP)`),
        "",
        "사용 예시: \"망원역 근처, 혼자, 1시간, 1만 원 이하, 새로운 거 해 보고 싶어\"",
        "말할 수 있는 조건: 위치(역·동네 이름), 시간(30~240분), 예산(원), 동행(혼자/친구/연인/가족), 기분(차분/활동/새로움/맛), 실내만 여부, 날짜(YYYY-MM-DD)",
        "마음에 안 들면 \"다시 뽑아 줘\", 끝나면 \"완료했어, 후기: ...\", 기록은 모험가 코드로 \"내 모험 기록 보여 줘\".",
      ];
      return text(lines.join("\n"));
    },
  );

  server.registerTool(
    "start_side_quest",
    {
      title: "사이드 퀘스트 만들기 / 다시 뽑기",
      description: [
        "위치·시간·예산·동행·기분을 받아 지금 바로 할 수 있는 사이드 퀘스트 1개를 만든다. 카카오맵에서 근처 무대 장소를 찾아 미션 단계, 장소, 카카오맵 링크, 예상 시간·비용, 완료 조건, 보상 XP, quest_id를 돌려준다.",
        "사용자가 할 거리·퀘스트를 원하거나 위치를 말하면 이 도구를 쓴다. 말하지 않은 조건은 비워 두면 기본값(60분, 10,000원, 혼자, 새로움, 실외 포함, 오늘 날짜)을 쓰고 결과에 '가정한 값'으로 표시된다. 되묻지 말고 바로 호출한다.",
        "사용자가 '다시 뽑아 줘'라고 하면 직전 결과의 quest_id를 reroll_from에 넣어 호출한다(다른 조건은 비워 둔다). 다시 뽑으면 직전과 다른 종류의 퀘스트가 나온다.",
        "메시지에 '(날짜 2026-12-15 기준)'처럼 날짜가 있으면 date에 'YYYY-MM-DD'로 넣는다. 같은 조건·날짜·다시뽑기 번호면 항상 같은 퀘스트가 나온다.",
      ].join(" "),
      inputSchema: {
        location: z.string().max(100).optional().describe("역·동네·장소 이름. 예: 망원역, 성수동. reroll_from이 없으면 필수"),
        minutes: num().optional().describe("쓸 수 있는 시간(분). 30~240, 기본 60"),
        budget_won: num().optional().describe("예산(원). 0이면 0원 퀘스트만, 기본 10000"),
        companions: z.enum(COMPANIONS).optional().describe("동행: 혼자/친구/연인/가족, 기본 혼자"),
        mood: z.enum(MOODS).optional().describe("기분: 차분/활동/새로움/맛, 기본 새로움"),
        indoor_only: bool().optional().describe("비가 오거나 실내만 원하면 true"),
        date: z.string().optional().describe("기준 날짜 YYYY-MM-DD(한국 시간). 비우면 오늘"),
        reroll: num().optional().describe("다시뽑기 번호 0~99. 보통 비워 둔다"),
        reroll_from: z.string().max(200).optional().describe("다시 뽑을 때 직전 퀘스트의 quest_id"),
      },
    },
    async (args) => {
      const assumed: string[] = [];
      let c: QuestConditions;
      let avoid: QuestTypeCode | undefined;

      if (args.reroll_from && args.reroll_from.trim()) {
        const prev = engine.decodeQuestId(args.reroll_from);
        if (!prev) return text("quest_id가 올바르지 않아요. 직전 퀘스트 결과의 quest_id를 그대로 넣어 주세요.");
        const { type: prevType, ...prevConditions } = prev;
        c = { ...prevConditions, reroll: Math.min(prev.reroll + 1, 99) };
        avoid = prevType;
        if (args.reroll !== undefined) c.reroll = clamp(args.reroll, 0, 99);
      } else {
        const location = cleanLocation(args.location ?? "");
        if (!location) return text("위치를 알려 주세요. 역 이름이나 동 이름이면 돼요. 예: 망원역, 성수동");
        let date = todayKst();
        if (args.date !== undefined) {
          if (!isValidDate(args.date.trim())) return text("날짜는 2026-12-15처럼 YYYY-MM-DD 형식으로 알려 주세요.");
          date = args.date.trim();
        } else assumed.push(`날짜 ${date}(오늘)`);
        if (args.minutes === undefined) assumed.push(`시간 ${DEFAULTS.minutes}분`);
        if (args.budget_won === undefined) assumed.push(`예산 ${won(DEFAULTS.budgetWon)}`);
        if (args.companions === undefined) assumed.push(`동행 ${DEFAULTS.companions}`);
        if (args.mood === undefined) assumed.push(`기분 ${DEFAULTS.mood}`);
        if (args.indoor_only === undefined) assumed.push("실외 포함");
        c = {
          location,
          date,
          minutes: clamp(args.minutes ?? DEFAULTS.minutes, 30, 240),
          budgetWon: clamp(args.budget_won ?? DEFAULTS.budgetWon, 0, 1_000_000),
          companions: args.companions ?? DEFAULTS.companions,
          mood: args.mood ?? DEFAULTS.mood,
          indoorOnly: args.indoor_only ?? false,
          reroll: clamp(args.reroll ?? 0, 0, 99),
        };
      }

      const result = await engine.start(c, avoid);
      if (!result.ok) {
        return text(`'${c.location}' 위치를 찾지 못했어요. 역 이름이나 동 이름으로 다시 알려 주세요. 예: 망원역, 성수동`);
      }
      return text(formatQuest(result.quest, assumed));
    },
  );

  server.registerTool(
    "complete_quest",
    {
      title: "퀘스트 완료 보고",
      description:
        "사용자가 퀘스트를 끝냈다고 하면 사용한다. 직전 퀘스트의 quest_id와(있으면) 모험가 코드, 한 줄 후기를 받아 XP·레벨·새 칭호와 새 모험가 코드를 돌려준다. 모험가 코드가 없으면 새로 발급한다. 후기를 남기면 5 XP를 더 준다. 같은 퀘스트를 같은 코드로 다시 완료해도 XP는 한 번만 준다(최근 완료 20개 기준).",
      inputSchema: {
        quest_id: z.string().max(200).describe("완료한 퀘스트의 quest_id (SQ.로 시작)"),
        adventurer_code: z.string().max(400).optional().describe("지금까지의 모험가 코드 (AQ1.로 시작). 처음이면 비움"),
        memo: z.string().max(200).optional().describe("한 줄 후기"),
      },
    },
    async (args) => {
      const r = engine.complete(args.quest_id, args.adventurer_code, args.memo);
      if (!r.ok) {
        return text(
          r.reason === "bad_quest_id"
            ? "quest_id가 올바르지 않아요. 퀘스트 결과에 있던 quest_id를 그대로 넣어 주세요."
            : "모험가 코드가 올바르지 않아요. 받은 코드를 한 글자도 바꾸지 말고 그대로 넣어 주세요.",
        );
      }
      const lines = r.alreadyDone
        ? [`이미 완료한 퀘스트예요. XP는 한 번만 받을 수 있어요. (현재 레벨 ${r.level}, 총 ${r.progress.xp} XP)`]
        : [
            `🎉 ${r.type.emoji} ${r.type.name} 퀘스트 완료!`,
            `획득 XP: ${r.gainedXp}${r.memoBonus ? ` (기본 ${r.type.xp} + 후기 보너스 ${r.memoBonus})` : ""}`,
            `레벨 ${r.level} · 총 ${r.progress.xp} XP`,
            r.newTitles.length ? `새 칭호: ${r.newTitles.map((t) => `'${t}'`).join(", ")}` : "새 칭호: 없음",
          ];
      if (!r.alreadyDone && args.memo?.trim()) lines.push(`후기: ${args.memo.trim().slice(0, 200)}`);
      lines.push(`모험가 코드: ${r.code}`, "(다음에 이 코드를 알려 주면 기록을 이어 갈 수 있어요. 한 글자도 바꾸지 말고 저장해 두세요.)");
      return text(lines.join("\n"));
    },
  );

  server.registerTool(
    "get_quest_log",
    {
      title: "모험 기록 조회",
      description:
        "사용자가 모험가 코드(AQ1.로 시작)를 주며 기록·레벨·칭호를 물으면 사용한다. 레벨, 총 XP, 종류별 완료 횟수, 칭호, 다음에 해 볼 만한 퀘스트 종류를 돌려준다.",
      inputSchema: {
        adventurer_code: z.string().max(400).describe("모험가 코드 (AQ1.로 시작)"),
      },
    },
    async (args) => {
      const r = engine.log(args.adventurer_code);
      if (!r.ok) return text("모험가 코드가 올바르지 않아요. 받은 코드를 한 글자도 바꾸지 말고 그대로 넣어 주세요.");
      const done = QUEST_TYPES.filter((t) => r.progress.counts[t.code] > 0).map(
        (t) => `${t.emoji} ${t.name} ${r.progress.counts[t.code]}회`,
      );
      const lines = [
        `레벨 ${r.level} · 총 ${r.progress.xp} XP (다음 레벨까지 ${r.xpToNext} XP)`,
        `완료한 퀘스트: ${r.total}개${done.length ? ` (${done.join(", ")})` : ""}`,
        `칭호: ${r.titles.length ? r.titles.map((t) => `'${t}'`).join(", ") : "아직 없음"}`,
        `다음 추천: ${r.next.emoji} ${r.next.name} — ${r.next.summary}`,
      ];
      return text(lines.join("\n"));
    },
  );
}
