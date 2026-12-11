// Signed, readable strings that carry state without a database:
// quest_id (quest conditions) and adventurer code (progress).

import { createHmac, timingSafeEqual } from "node:crypto";
import { COMPANIONS, MOODS, QUEST_TYPES, TYPE_BY_LETTER } from "./questTypes.js";
import type { Companion, Mood, QuestTypeCode } from "./questTypes.js";

export interface QuestConditions {
  location: string;
  date: string; // YYYY-MM-DD (KST)
  minutes: number;
  budgetWon: number;
  companions: Companion;
  mood: Mood;
  indoorOnly: boolean;
  reroll: number;
}

export interface QuestRef extends QuestConditions {
  type: QuestTypeCode;
}

export interface Progress {
  xp: number;
  counts: Record<QuestTypeCode, number>;
  recent: string[]; // short signatures of completed quests (latest last)
}

const RECENT_MAX = 20;

export class Signer {
  constructor(private readonly secret: string) {
    if (secret.length < 32) throw new Error("QUEST_SIGNING_SECRET must be at least 32 characters");
  }

  sign(text: string, length: number): string {
    return createHmac("sha256", this.secret).update(text).digest("hex").slice(0, length);
  }

  verify(text: string, sig: string, length: number): boolean {
    const expected = Buffer.from(this.sign(text, length));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}

// Location goes last because it may contain dots; spaces become underscores.
// SQ.<yyyymmdd>.<minutes>.<budget>.<companion#>.<mood#>.<indoor>.<reroll>.<typeLetter>.<location>.<sig>
export function encodeQuestId(signer: Signer, q: QuestRef): string {
  const letter = QUEST_TYPES.find((t) => t.code === q.type)!.letter;
  const body = [
    "SQ",
    q.date.replaceAll("-", ""),
    q.minutes,
    q.budgetWon,
    COMPANIONS.indexOf(q.companions),
    MOODS.indexOf(q.mood),
    q.indoorOnly ? 1 : 0,
    q.reroll,
    letter,
    q.location.replace(/\s+/g, "+"),
  ].join(".");
  return `${body}.${signer.sign(body, 8)}`;
}

export function decodeQuestId(signer: Signer, raw: string): QuestRef | null {
  const id = raw.trim();
  const parts = id.split(".");
  if (parts.length < 11 || parts[0] !== "SQ") return null;
  const sig = parts[parts.length - 1];
  const body = parts.slice(0, -1).join(".");
  if (!signer.verify(body, sig, 8)) return null;

  const [, ymd, minutes, budget, comp, mood, indoor, reroll, letter] = parts;
  const location = parts.slice(9, -1).join(".").replace(/\+/g, " ");
  const type = TYPE_BY_LETTER.get(letter);
  const ints = [minutes, budget, comp, mood, reroll];
  if (!/^\d{8}$/.test(ymd) || !type || !location || ints.some((s) => !/^\d{1,7}$/.test(s))) return null;
  const companions = COMPANIONS[Number(comp)];
  const moodValue = MOODS[Number(mood)];
  if (!companions || !moodValue || (indoor !== "0" && indoor !== "1")) return null;
  return {
    location,
    date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`,
    minutes: Math.min(240, Math.max(30, Number(minutes))),
    budgetWon: Math.min(1_000_000, Number(budget)),
    companions,
    mood: moodValue,
    indoorOnly: indoor === "1",
    reroll: Math.min(99, Number(reroll)),
    type: type.code,
  };
}

export function questSignature(questId: string): string {
  return questId.trim().split(".").pop()!.slice(0, 6).toLowerCase();
}

export function emptyProgress(): Progress {
  const counts = Object.fromEntries(QUEST_TYPES.map((t) => [t.code, 0])) as Record<QuestTypeCode, number>;
  return { xp: 0, counts, recent: [] };
}

// AQ1.<xp>.<count per type in catalog order, dash-joined>.<recent sigs dash-joined or 0>.<sig>
export function encodeAdventurerCode(signer: Signer, p: Progress): string {
  const recent = p.recent.slice(-RECENT_MAX);
  const body = [
    "AQ1",
    p.xp,
    QUEST_TYPES.map((t) => p.counts[t.code]).join("-"),
    recent.length ? recent.join("-") : "0",
  ].join(".");
  return `${body}.${signer.sign(body, 10)}`;
}

export function decodeAdventurerCode(signer: Signer, raw: string): Progress | null {
  const code = raw.trim();
  const parts = code.split(".");
  if (parts.length !== 5 || parts[0] !== "AQ1") return null;
  const body = parts.slice(0, 4).join(".");
  if (!signer.verify(body, parts[4], 10)) return null;

  if (!/^\d{1,7}$/.test(parts[1]) || !/^\d{1,5}(-\d{1,5})*$/.test(parts[2])) return null;
  const xp = Number(parts[1]);
  const nums = parts[2].split("-").map(Number);
  if (nums.length !== QUEST_TYPES.length) return null;
  const counts = Object.fromEntries(QUEST_TYPES.map((t, i) => [t.code, nums[i]])) as Record<QuestTypeCode, number>;
  const recent = parts[3] === "0" ? [] : parts[3].split("-");
  return { xp, counts, recent };
}

export const RECENT_LIMIT = RECENT_MAX;
