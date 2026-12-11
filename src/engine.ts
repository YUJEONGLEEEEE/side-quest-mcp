// Quest engine. Same conditions + same date + same reroll number => same quest.
// No language model runs here; all choices come from a seeded random generator.

import { createHash } from "node:crypto";
import {
  COLORS,
  FRANCHISE_NAMES,
  MOOD_FAVORITES,
  QUEST_TYPES,
  TYPE_BY_CODE,
} from "./questTypes.js";
import type { QuestType, QuestTypeCode } from "./questTypes.js";
import type { Place, PlaceSearch } from "./kakao.js";
import {
  decodeAdventurerCode,
  decodeQuestId,
  emptyProgress,
  encodeAdventurerCode,
  encodeQuestId,
  questSignature,
  RECENT_LIMIT,
} from "./codes.js";
import type { Progress, QuestConditions, QuestRef, Signer } from "./codes.js";

// ---------- seeded random ----------

export function seedFrom(text: string): number {
  return createHash("sha256").update(text).digest().readUInt32BE(0);
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)];
}

// ---------- conditions ----------

export function radiusFor(minutes: number): number {
  if (minutes <= 30) return 500;
  if (minutes <= 60) return 1000;
  return 2000;
}

export function eligibleTypes(c: QuestConditions): QuestType[] {
  return QUEST_TYPES.filter((t) => {
    if (c.budgetWon === 0 && !["SMALL", "EXPLORE", "COLOR"].includes(t.code)) return false;
    if (c.indoorOnly && !t.indoor) return false;
    if (c.companions === "혼자" && t.code === "DUO") return false;
    if (c.companions !== "혼자" && t.code === "SOLO") return false;
    if (c.minutes < t.minMinutes) return false;
    if (t.minCost > c.budgetWon) return false;
    return true;
  });
}

function chooseType(rand: () => number, c: QuestConditions, avoid?: QuestTypeCode): QuestType {
  let pool = eligibleTypes(c);
  if (pool.length === 0) return TYPE_BY_CODE.get(c.indoorOnly ? "INDOOR" : "SMALL")!;
  // On reroll, skip the previous type so the new quest is visibly different.
  if (avoid && pool.length > 1) pool = pool.filter((t) => t.code !== avoid);
  const favorites = MOOD_FAVORITES[c.mood];
  const weighted = pool.flatMap((t) => (favorites.includes(t.code) ? [t, t, t] : [t]));
  return pick(rand, weighted);
}

// A chain if the name matches a known brand, or Kakao's category path ends with a brand
// that also appears in the place name (e.g. "커피전문점 > 스타벅스" for "스타벅스 성수점").
export function isFranchise(name: string, category = ""): boolean {
  const n = name.replace(/\s+/g, "").toLowerCase();
  if (FRANCHISE_NAMES.some((f) => n.includes(f.toLowerCase()))) return true;
  const segments = category.split(">").map((s) => s.trim());
  const last = segments[segments.length - 1]?.replace(/\s+/g, "").toLowerCase() ?? "";
  return segments.length >= 3 && last.length >= 2 && n.includes(last);
}

// "OO역점", "서울숲점" style names are branches of a chain.
export function isBranch(name: string): boolean {
  return /\s\S*점$/.test(name.trim()) || /(본점|직영점|지점)$/.test(name.trim());
}

// Places that do not suit a daytime, all-ages quest, or are not what the category promises.
export function isSuitable(p: Place, code: string | null): boolean {
  const cat = p.category;
  if (/술집|호프|주점|유흥|온천|모텔|숙박|호텔|연회|웨딩|예식/.test(cat + " " + p.name)) return false;
  if (code === "CE7" && !cat.startsWith("음식점")) return false; // drop comic/board-game rooms
  return true;
}

// ---------- quest generation ----------

const TYPICAL_MINUTES: Record<QuestTypeCode, number> = {
  EXPLORE: 40, LOCAL: 45, COLOR: 30, FIRST: 60, SOLO: 40, DUO: 60, INDOOR: 40, SMALL: 30,
};

export interface Stage {
  name: string;
  address: string;
  distanceM: number | null;
  mapUrl: string;
  isStartPoint: boolean;
  fromKeyword: string | null; // set when the stage came from a keyword search (e.g. 서점)
}

interface Rolls {
  variant: number;
  color: number;
  source: number;
  pick: number;
}

export interface Quest {
  questId: string;
  type: QuestType;
  title: string;
  steps: string[];
  doneWhen: string;
  stage: Stage | null;
  minutes: number;
  costWon: number;
  xp: number;
  conditions: QuestConditions;
  notes: string[];
}

export type StartResult =
  | { ok: true; quest: Quest }
  | { ok: false; reason: "location_not_found" | "bad_quest_id" };

export function kakaoMapLink(name: string, y: number, x: number): string {
  return `https://map.kakao.com/link/map/${encodeURIComponent(name)},${y},${x}`;
}

export class QuestEngine {
  constructor(
    private readonly places: PlaceSearch,
    private readonly signer: Signer,
  ) {}

  decodeQuestId(id: string): QuestRef | null {
    return decodeQuestId(this.signer, id);
  }

  async start(c: QuestConditions, avoid?: QuestTypeCode): Promise<StartResult> {
    const seedText = [c.location, c.date, c.minutes, c.budgetWon, c.companions, c.mood, c.indoorOnly, c.reroll].join("|");
    const rand = mulberry32(seedFrom(seedText));
    const notes: string[] = [];

    let type = chooseType(rand, c, avoid);
    if (eligibleTypes(c).length === 0) {
      notes.push("조건(예산·실내 여부)에 딱 맞는 종류가 없어 가장 가까운 퀘스트로 골랐어요.");
    }
    // Drawn up front so fallbacks never shift later choices.
    const rolls: Rolls = { variant: rand(), color: rand(), source: rand(), pick: rand() };

    let center: Place | null = null;
    let searchFailed = false;
    try {
      center = await this.places.findLocation(c.location);
      if (!center) return { ok: false, reason: "location_not_found" };
    } catch {
      searchFailed = true;
    }

    let stage: Stage | null = null;
    if (center && type.sources.length > 0) {
      try {
        stage = await this.findStage(type, center, c, rolls);
        if (!stage) {
          const fallback = TYPE_BY_CODE.get(c.indoorOnly ? "INDOOR" : "COLOR")!;
          notes.push(
            fallback.code === type.code
              ? `근처에서 알맞은 무대를 찾지 못해 출발 지점 주변에서 하도록 안내했어요.`
              : `근처에서 '${type.name}' 무대를 찾지 못해 '${fallback.name}'(으)로 바꿨어요.`,
          );
          if (fallback.code !== type.code && fallback.sources.length > 0) {
            stage = await this.findStage(fallback, center, c, rolls);
          }
          type = fallback;
        }
      } catch {
        searchFailed = true;
      }
    }
    if (searchFailed) {
      const fallback = TYPE_BY_CODE.get(c.indoorOnly ? "INDOOR" : "COLOR")!;
      notes.push(`장소 검색이 잠시 안 돼서 장소 없이 할 수 있는 '${fallback.name}'(으)로 바꿨어요.`);
      type = fallback;
      stage = null;
    }
    if (!stage && center) {
      stage = {
        name: center.name,
        address: center.address,
        distanceM: 0,
        mapUrl: kakaoMapLink(center.name, center.y, center.x),
        isStartPoint: true,
        fromKeyword: null,
      };
    }
    if (type.code === "INDOOR" && stage?.isStartPoint) {
      notes.push("실내 무대를 찾지 못해 출발 지점 근처 실내 공간에서 하도록 안내했어요.");
    }

    const ref: QuestRef = { ...c, type: type.code };
    const questId = encodeQuestId(this.signer, ref);
    const text = buildMission(type, stage, c, rolls);
    const costWon = Math.min(type.typicalCost, c.budgetWon);
    return {
      ok: true,
      quest: {
        questId,
        type,
        title: text.title,
        steps: text.steps,
        doneWhen: text.doneWhen,
        stage,
        minutes: Math.min(c.minutes, TYPICAL_MINUTES[type.code]),
        costWon,
        xp: type.xp,
        conditions: c,
        notes,
      },
    };
  }

  private async findStage(type: QuestType, center: Place, c: QuestConditions, rolls: Rolls): Promise<Stage | null> {
    const radius = radiusFor(c.minutes);
    const source = type.sources[Math.floor(rolls.source * type.sources.length)];
    const ordered = [source, ...type.sources.filter((s) => s !== source)];
    for (const s of ordered) {
      const list =
        s.kind === "category"
          ? await this.places.searchCategory(s.code, center.x, center.y, radius)
          : await this.places.searchKeyword(s.query, center.x, center.y, radius);
      const usable = list
        .filter((p) => isSuitable(p, s.kind === "category" ? s.code : null))
        .filter((p) => (type.localOnly ? !isFranchise(p.name, p.category) && !isBranch(p.name) : true))
        .filter((p) => p.distance === null || p.distance <= radius)
        .slice(0, 10);
      if (usable.length > 0) {
        const p = usable[Math.floor(rolls.pick * usable.length)];
        return {
          name: p.name,
          address: p.address,
          distanceM: p.distance,
          mapUrl: kakaoMapLink(p.name, p.y, p.x),
          isStartPoint: false,
          fromKeyword: s.kind === "keyword" ? s.query : null,
        };
      }
    }
    return null;
  }

  // ---------- completion & log ----------

  complete(questId: string, adventurerCode: string | undefined, memo: string | undefined) {
    const ref = decodeQuestId(this.signer, questId);
    if (!ref) return { ok: false as const, reason: "bad_quest_id" as const };
    let before: Progress = emptyProgress();
    if (adventurerCode && adventurerCode.trim()) {
      const decoded = decodeAdventurerCode(this.signer, adventurerCode);
      if (!decoded) return { ok: false as const, reason: "bad_code" as const };
      before = decoded;
    }
    const sig = questSignature(questId);
    const type = TYPE_BY_CODE.get(ref.type)!;
    if (before.recent.includes(sig)) {
      return {
        ok: true as const,
        alreadyDone: true,
        type,
        gainedXp: 0,
        progress: before,
        level: levelOf(before.xp),
        newTitles: [] as string[],
        code: encodeAdventurerCode(this.signer, before),
      };
    }
    const memoBonus = memo && memo.trim().length > 0 ? 5 : 0;
    const gainedXp = type.xp + memoBonus;
    const after: Progress = {
      xp: before.xp + gainedXp,
      counts: { ...before.counts, [ref.type]: before.counts[ref.type] + 1 },
      recent: [...before.recent, sig].slice(-RECENT_LIMIT),
    };
    const had = new Set(titlesOf(before));
    return {
      ok: true as const,
      alreadyDone: false,
      type,
      gainedXp,
      memoBonus,
      progress: after,
      level: levelOf(after.xp),
      newTitles: titlesOf(after).filter((t) => !had.has(t)),
      code: encodeAdventurerCode(this.signer, after),
    };
  }

  log(adventurerCode: string) {
    const p = decodeAdventurerCode(this.signer, adventurerCode);
    if (!p) return { ok: false as const, reason: "bad_code" as const };
    const total = QUEST_TYPES.reduce((s, t) => s + p.counts[t.code], 0);
    const next = [...QUEST_TYPES].sort((a, b) => p.counts[a.code] - p.counts[b.code])[0];
    return {
      ok: true as const,
      progress: p,
      total,
      level: levelOf(p.xp),
      xpToNext: 100 - (p.xp % 100),
      titles: titlesOf(p),
      next,
    };
  }
}

// ---------- levels & titles ----------

export function levelOf(xp: number): number {
  return Math.floor(xp / 100) + 1;
}

const TYPE_TITLES: Record<QuestTypeCode, string> = {
  EXPLORE: "골목 탐험가",
  LOCAL: "단골 예비생",
  COLOR: "색깔 사냥꾼",
  FIRST: "처음 수집가",
  SOLO: "혼자서도 잘해요",
  DUO: "함께라서 좋아",
  INDOOR: "비 오는 날의 모험가",
  SMALL: "0원의 달인",
};

export function titlesOf(p: Progress): string[] {
  const total = QUEST_TYPES.reduce((s, t) => s + p.counts[t.code], 0);
  const titles: string[] = [];
  if (total >= 1) titles.push("첫 발걸음");
  for (const t of QUEST_TYPES) if (p.counts[t.code] >= 3) titles.push(TYPE_TITLES[t.code]);
  if (total >= 10) titles.push("열 걸음 모험가");
  return titles;
}

// ---------- mission text ----------

function buildMission(type: QuestType, stage: Stage | null, c: QuestConditions, rolls: Rolls) {
  const place = stage ? stage.name : "출발 지점";
  const near = stage?.isStartPoint ? `${place} 주변` : place;
  const v = Math.floor(rolls.variant * 2);
  const color = COLORS[Math.floor(rolls.color * COLORS.length)];
  const people = c.companions === "혼자" ? "" : `${c.companions}와(과) `;

  switch (type.code) {
    case "EXPLORE":
      return v === 0
        ? {
            title: `${near}에서 지도 없이 골목 탐험`,
            steps: [`${near}에 도착하면 지도 앱을 끄고 10분 동안 처음 보는 골목으로만 걷기`, "가장 오래돼 보이는 간판 하나를 찾아 사진 찍기", "돌아오는 길을 지도 없이 찾아보기"],
            doneWhen: "오래된 간판 사진 1장",
          }
        : {
            title: `${near} 주변 '처음 보는 것' 3개 찾기`,
            steps: [`${near}에서 출발해 평소 안 가던 방향으로 걷기`, "처음 보는 가게·벽화·나무 3개를 찾아 사진 찍기", "셋 중 가장 마음에 드는 것에 이름 붙이기"],
            doneWhen: "처음 보는 것 사진 3장과 이름 1개",
          };
    case "LOCAL":
      return v === 0
        ? {
            title: `${place}에서 사장님 추천 받기`,
            steps: [`${place}에 가서 "가장 자신 있는 메뉴가 뭐예요?"라고 묻기`, "추천받은 메뉴를 주문하고 추천 이유 들어 보기", "가게에서 기억에 남는 것 하나를 메모하기"],
            doneWhen: "추천 메뉴 주문과 추천 이유 한 줄 메모",
          }
        : {
            title: `${place}의 단골 메뉴 알아내기`,
            steps: [`${place}에 가서 "단골손님이 가장 많이 시키는 메뉴"를 묻기`, "그 메뉴를 먹어 보고 맛을 한 단어로 정리하기", "다음에 다시 올지 정하기"],
            doneWhen: "단골 메뉴 이름과 맛 한 단어",
          };
    case "COLOR":
      return {
        title: `오늘의 색 '${color.name}' 컬러 헌트`,
        steps: [`${near}에서 출발해 ${color.name}색 물건 찾기 (힌트: ${color.hint})`, `서로 다른 ${color.name}색 물건 5개를 사진으로 남기기`, "가장 의외였던 하나를 골라 이유 한 줄 쓰기"],
        doneWhen: `${color.name}색 물건 사진 5장`,
      };
    case "FIRST":
      return {
        title: `${place}에서 처음 보는 장르 경험하기`,
        steps: [`${place}에 가서 지금 열리는 전시·공연·프로그램 확인하기`, "평소라면 고르지 않았을 것 하나를 골라 끝까지 보기", "가장 기억에 남는 장면이나 작품 하나를 한 줄로 쓰기"],
        doneWhen: "관람한 것 이름과 한 줄 감상",
      };
    case "SOLO":
      return {
        title: `${place}에서 폰 없이 30분`,
        steps: [`${place}에 가서 창가나 바깥이 보이는 자리에 앉기`, "30분 동안 휴대폰을 가방에 넣고 지나가는 사람과 풍경 관찰하기", "관찰한 것 3가지를 종이나 메모에 적기"],
        doneWhen: "관찰 메모 3줄",
      };
    case "DUO":
      return v === 0
        ? {
            title: `${place}에서 서로 대신 골라 주기`,
            steps: [`${people}${place}에 가기`, "각자 메뉴(또는 볼거리)를 상대방이 대신 골라 주기", "서로의 사진을 한 장씩 찍어 주기"],
            doneWhen: "서로 골라 준 것 2개와 사진 2장",
          }
        : {
            title: `${place}에서 '처음 해 보는 것' 하나씩`,
            steps: [`${people}${place}에 가기`, "둘 다 한 번도 안 해 본 것 하나를 정해서 같이 해 보기", "끝나고 서로 한 줄 후기 말해 주기"],
            doneWhen: "같이 한 것 1개와 서로의 한 줄 후기",
          };
    case "INDOOR":
      return stage?.fromKeyword === "서점"
        ? {
            title: `${place}에서 표지만 보고 책 고르기`,
            steps: [`${place}에 가기`, "제목·작가를 보지 않고 표지만 보고 마음에 드는 책 한 권 고르기", "고른 이유를 한 줄로 쓰기"],
            doneWhen: "고른 책 표지 사진 1장과 이유 한 줄",
          }
        : {
            title: `${near}에서 오늘의 한 문장 찾기`,
            steps: [`${near}의 실내 공간에 가기`, "책·포스터·설명판에서 마음에 드는 문장 하나 찾기", "그 문장을 메모하고 왜 골랐는지 한 줄 쓰기"],
            doneWhen: "찾은 문장 1개와 이유 한 줄",
          };
    case "SMALL":
    default:
      return v === 0
        ? {
            title: `${near}에서 최애 벤치 고르기`,
            steps: [`${near}에서 벤치나 앉을 곳 3곳 찾아 1분씩 앉아 보기`, "각 자리에서 보이는 풍경을 사진 한 장씩 찍기", "그중 최애 자리를 고르고 이유 한 줄 쓰기"],
            doneWhen: "앉아 본 자리 사진 3장과 최애 1곳",
          }
        : {
            title: `${near}에서 소리 수집하기`,
            steps: [`${near}에서 조용한 곳을 찾아 1분 동안 눈 감고 듣기`, "들린 소리 5가지를 적기", "가장 기분 좋았던 소리 하나 고르기"],
            doneWhen: "들린 소리 5가지 메모",
          };
  }
}
