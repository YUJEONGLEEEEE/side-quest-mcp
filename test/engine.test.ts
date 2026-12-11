import { test } from "node:test";
import assert from "node:assert/strict";
import { QuestEngine, eligibleTypes, isBranch, isFranchise, isSuitable, radiusFor, titlesOf } from "../src/engine.js";
import { Signer, decodeAdventurerCode, decodeQuestId, emptyProgress } from "../src/codes.js";
import type { QuestConditions } from "../src/codes.js";
import type { Place, PlaceSearch } from "../src/kakao.js";
import { PlaceSearchError } from "../src/kakao.js";
import { cleanLocation, formatQuest, isValidDate } from "../src/tools.js";

const SECRET = "test-secret-0123456789abcdef0123456789abcdef";

function place(name: string, distance: number): Place {
  return { name, category: "음식점 > 카페", address: "서울 마포구 어딘가", x: 126.91, y: 37.556, url: "http://place.map.kakao.com/1", distance };
}

class FakeSearch implements PlaceSearch {
  calls = 0;
  constructor(private readonly mode: "normal" | "empty" | "fail" | "nolocation" = "normal") {}
  async findLocation(query: string) {
    this.calls++;
    if (this.mode === "fail") throw new PlaceSearchError("down");
    if (this.mode === "nolocation") return null;
    return place(query, 0);
  }
  async searchCategory(code: string, _x: number, _y: number, radius: number) {
    this.calls++;
    if (this.mode === "empty") return [];
    return [
      place(`스타벅스 ${code}점`, 50),
      place(`동네${code}가게A`, 120),
      place(`동네${code}가게B`, 300),
      place(`동네${code}가게C`, Math.min(900, radius)),
      place(`먼가게${code}`, radius + 500),
    ];
  }
  async searchKeyword(query: string) {
    this.calls++;
    if (this.mode === "empty") return [];
    return [place(`${query}1`, 200), place(`${query}2`, 400)];
  }
}

const base: QuestConditions = {
  location: "망원역",
  date: "2026-12-15",
  minutes: 60,
  budgetWon: 10000,
  companions: "혼자",
  mood: "새로움",
  indoorOnly: false,
  reroll: 0,
};

function engine(mode?: "normal" | "empty" | "fail" | "nolocation") {
  return new QuestEngine(new FakeSearch(mode), new Signer(SECRET));
}

async function startOk(e: QuestEngine, c: QuestConditions, avoid?: import("../src/questTypes.js").QuestTypeCode) {
  const r = await e.start(c, avoid);
  assert.ok(r.ok, "quest should be created");
  return r.quest;
}

test("same conditions give the same quest", async () => {
  const a = await startOk(engine(), base);
  const b = await startOk(engine(), base);
  assert.equal(a.questId, b.questId);
  assert.deepEqual(a.steps, b.steps);
  assert.deepEqual(a.stage, b.stage);
});

test("reroll numbers produce different quests", async () => {
  const ids = new Set<string>();
  const titles = new Set<string>();
  for (let r = 0; r < 6; r++) {
    const q = await startOk(engine(), { ...base, reroll: r });
    ids.add(q.questId);
    titles.add(`${q.type.code}|${q.title}|${q.stage?.name}`);
  }
  assert.equal(ids.size, 6);
  assert.ok(titles.size >= 3, `expected variety, got ${titles.size}`);
});

test("different date changes the quest seed", async () => {
  const seen = new Set<string>();
  for (const d of ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]) {
    const q = await startOk(engine(), { ...base, date: d });
    seen.add(`${q.type.code}|${q.title}|${q.stage?.name}`);
  }
  assert.ok(seen.size >= 2);
});

test("filters: alone never gets DUO; companions never get SOLO", async () => {
  for (let r = 0; r < 40; r++) {
    const alone = await startOk(engine(), { ...base, reroll: r });
    assert.notEqual(alone.type.code, "DUO");
    const friends = await startOk(engine(), { ...base, companions: "친구", minutes: 120, budgetWon: 30000, reroll: r });
    assert.notEqual(friends.type.code, "SOLO");
  }
});

test("filters: indoor only gives indoor types", async () => {
  for (let r = 0; r < 40; r++) {
    const q = await startOk(engine(), { ...base, location: "성수역", companions: "친구", minutes: 120, budgetWon: 30000, indoorOnly: true, reroll: r });
    assert.ok(q.type.indoor, `${q.type.code} is not indoor`);
    assert.notEqual(q.type.code, "SOLO");
  }
});

test("filters: zero budget gives free types with zero cost", async () => {
  for (let r = 0; r < 30; r++) {
    const q = await startOk(engine(), { ...base, budgetWon: 0, reroll: r });
    assert.ok(["SMALL", "EXPLORE", "COLOR"].includes(q.type.code));
    assert.equal(q.costWon, 0);
  }
});

test("cost and time never exceed the user's limits", async () => {
  for (let r = 0; r < 40; r++) {
    const c = { ...base, minutes: 30 + (r % 4) * 30, budgetWon: [3000, 10000, 30000][r % 3], reroll: r };
    const q = await startOk(engine(), c);
    assert.ok(q.costWon <= c.budgetWon);
    assert.ok(q.minutes <= c.minutes);
    if (q.type.code === "FIRST") assert.ok(c.minutes >= 60);
  }
});

test("stage stays within radius and skips franchises for local-only types", async () => {
  for (let r = 0; r < 40; r++) {
    const q = await startOk(engine(), { ...base, reroll: r });
    if (q.stage && !q.stage.isStartPoint) {
      assert.ok(q.stage.distanceM === null || q.stage.distanceM <= radiusFor(base.minutes));
      if (q.type.localOnly) assert.ok(!q.stage.name.includes("스타벅스"));
      assert.match(q.stage.mapUrl, /^https:\/\/map\.kakao\.com\/link\/map\//);
    }
  }
});

test("no places nearby falls back to a place-free quest", async () => {
  for (let r = 0; r < 10; r++) {
    const q = await startOk(engine("empty"), { ...base, reroll: r });
    assert.ok(q.stage);
    if (q.notes.length) assert.ok(["COLOR", "INDOOR"].includes(q.type.code));
  }
});

test("search outage falls back to COLOR (or INDOOR when indoor only)", async () => {
  const q = await startOk(engine("fail"), base);
  assert.equal(q.type.code, "COLOR");
  assert.equal(q.stage, null);
  assert.ok(q.notes.length > 0);
  const qi = await startOk(engine("fail"), { ...base, indoorOnly: true });
  assert.equal(qi.type.code, "INDOOR");
});

test("unknown location is reported", async () => {
  const r = await engine("nolocation").start(base);
  assert.deepEqual(r, { ok: false, reason: "location_not_found" });
});

test("quest_id round-trips and rejects tampering", async () => {
  const signer = new Signer(SECRET);
  const q = await startOk(engine(), { ...base, location: "서울숲 공원" });
  const ref = decodeQuestId(signer, q.questId);
  assert.ok(ref);
  assert.equal(ref.location, "서울숲 공원");
  assert.equal(ref.date, "2026-12-15");
  assert.equal(ref.type, q.type.code);
  const tampered = q.questId.replace(".60.", ".61.");
  const upper = q.questId.replace(/\.([0-9a-f]{8})$/, (_m, s: string) => "." + s.toUpperCase());
  if (/[a-f]/.test(q.questId.slice(-8))) assert.equal(decodeQuestId(signer, upper), null);
  assert.equal(decodeQuestId(signer, tampered), null);
  assert.equal(decodeQuestId(new Signer(SECRET + "x"), q.questId), null);
  assert.equal(decodeQuestId(signer, "garbage"), null);
});

test("complete: first completion issues code, first title and XP", async () => {
  const e = engine();
  const q = await startOk(e, base);
  const r = e.complete(q.questId, undefined, "사장님 추천 소금빵 최고");
  assert.ok(r.ok);
  assert.equal(r.alreadyDone, false);
  assert.equal(r.gainedXp, q.xp + 5);
  assert.deepEqual(r.newTitles, ["첫 발걸음"]);
  assert.equal(r.level, 1);
  const log = e.log(r.code);
  assert.ok(log.ok);
  assert.equal(log.total, 1);
  assert.equal(log.progress.xp, q.xp + 5);
  assert.deepEqual(log.titles, ["첫 발걸음"]);
});

test("complete is deterministic and never double counts", async () => {
  const e = engine();
  const q = await startOk(e, base);
  const a = e.complete(q.questId, undefined, "좋았어");
  const b = e.complete(q.questId, undefined, "좋았어");
  assert.ok(a.ok && b.ok);
  assert.equal(a.code, b.code);
  const again = e.complete(q.questId, a.code, "또");
  assert.ok(again.ok);
  assert.equal(again.alreadyDone, true);
  assert.equal(again.gainedXp, 0);
  assert.equal(again.code, a.code);
});

test("adventurer code rejects tampering", async () => {
  const e = engine();
  const q = await startOk(e, base);
  const r = e.complete(q.questId, undefined, undefined);
  assert.ok(r.ok);
  const forged = r.code.replace(/^AQ1\.\d+\./, "AQ1.9999.");
  assert.equal(e.log(forged).ok, false);
  assert.equal(e.complete(q.questId, forged, undefined).ok, false);
  assert.equal(decodeAdventurerCode(new Signer(SECRET), "AQ1.1.2.3.4"), null);
});

test("progress accumulates titles and levels", () => {
  const p = emptyProgress();
  p.counts.LOCAL = 3;
  p.counts.EXPLORE = 7;
  assert.deepEqual(titlesOf(p), ["첫 발걸음", "골목 탐험가", "단골 예비생", "열 걸음 모험가"]);
});

test("eligible types for scenario conditions", () => {
  const s1 = eligibleTypes(base).map((t) => t.code);
  assert.ok(!s1.includes("DUO"));
  const s2 = eligibleTypes({ ...base, companions: "친구", minutes: 120, budgetWon: 30000, indoorOnly: true }).map((t) => t.code);
  assert.deepEqual(s2.sort(), ["FIRST", "INDOOR", "LOCAL"].sort());
});

test("helpers validate input", () => {
  assert.equal(isValidDate("2026-12-15"), true);
  assert.equal(isValidDate("2026-02-30"), false);
  assert.equal(isValidDate("12/15"), false);
  assert.equal(cleanLocation("  망원역\n\t 근처  "), "망원역 근처");
  assert.equal(cleanLocation("x".repeat(80)).length, 40);
});

test("formatted quest includes id, map link and assumed values", async () => {
  const q = await startOk(engine(), base);
  const s = formatQuest(q, ["시간 60분"]);
  assert.ok(s.includes(`quest_id: ${q.questId}`));
  assert.ok(s.includes("가정한 값"));
  assert.ok(s.length < 1500, `tool output too long: ${s.length}`);
});

test("chain detection uses brand names and Kakao category brand suffix", () => {
  assert.equal(isFranchise("스타벅스 성수점", "음식점 > 카페 > 커피전문점 > 스타벅스"), true);
  assert.equal(isFranchise("한촌설렁탕 망원역점", "음식점 > 한식 > 설렁탕 > 한촌설렁탕"), true);
  assert.equal(isFranchise("맥파이앤타이거 성수티룸", "음식점 > 카페"), false);
  assert.equal(isFranchise("해달밥술", "음식점 > 한식"), false);
});

test("unsuitable places are filtered", () => {
  const p = (category: string) => ({ name: "x", category, address: "", x: 0, y: 0, url: "", distance: 1 });
  assert.equal(isSuitable(p("음식점 > 술집 > 와인바"), "FD6"), false);
  assert.equal(isSuitable(p("가정,생활 > 여가시설 > 만화방"), "CE7"), false);
  assert.equal(isSuitable(p("음식점 > 카페"), "CE7"), true);
  assert.equal(isSuitable(p("여행 > 관광,명소 > 온천"), "AT4"), false);
  assert.equal(isSuitable(p("문화,예술 > 문화시설 > 미술관"), "CT1"), true);
});

test("branch names are detected for local-only quests", () => {
  assert.equal(isBranch("타코벨 망원역점"), true);
  assert.equal(isBranch("레자미오네뜨 서울숲점"), true);
  assert.equal(isBranch("진성만두 망원본점"), true);
  assert.equal(isBranch("젤리샷케이크"), false);
  assert.equal(isBranch("카페품도"), false);
});

test("book mission only when the stage is a bookstore", async () => {
  for (let r = 0; r < 40; r++) {
    const q = await startOk(engine(), { ...base, location: "성수역", companions: "친구", minutes: 120, budgetWon: 30000, indoorOnly: true, reroll: r });
    if (q.title.includes("책 고르기")) assert.equal(q.stage?.fromKeyword, "서점");
  }
});

test("quest_id keeps 4-digit year, underscores and emoji-safe locations", async () => {
  const signer = new Signer(SECRET);
  for (const loc of ["a_b 역", "1.5번 출구", "서울숲 공원"]) {
    const q = await startOk(engine(), { ...base, location: loc, date: "2031-01-02" });
    const ref = decodeQuestId(signer, q.questId);
    assert.ok(ref);
    assert.equal(ref.location, loc);
    assert.equal(ref.date, "2031-01-02");
  }
  assert.equal(isValidDate("1999-05-01"), false);
  assert.equal(isValidDate("2100-01-01"), false);
  const trimmed = cleanLocation("a" + "🎉".repeat(60));
  assert.equal(Array.from(trimmed).length, 40);
  assert.ok(!/[\uD800-\uDBFF]$/.test(trimmed));
});

test("reroll with avoid never repeats the previous type when alternatives exist", async () => {
  for (let r = 0; r < 60; r++) {
    const c = { ...base, reroll: r };
    const prev = await startOk(engine(), c);
    const next = await startOk(engine(), { ...c, reroll: r + 1 }, prev.type.code);
    assert.notEqual(next.type.code, prev.type.code);
  }
});
