// Quest type catalog: names, place sources, cost and XP rules.

export type QuestTypeCode =
  | "EXPLORE"
  | "LOCAL"
  | "COLOR"
  | "FIRST"
  | "SOLO"
  | "DUO"
  | "INDOOR"
  | "SMALL";

export type PlaceSource =
  | { kind: "category"; code: string }
  | { kind: "keyword"; query: string };

export interface QuestType {
  code: QuestTypeCode;
  letter: string; // one-letter code stored inside quest_id
  emoji: string;
  name: string;
  summary: string;
  example: string;
  // Where the stage place comes from. Empty = no place search needed (start point is the stage).
  sources: PlaceSource[];
  // Exclude franchise chains so the quest leads to local shops.
  localOnly: boolean;
  minCost: number; // won, smallest realistic spend
  typicalCost: number; // won, shown as estimate (capped by budget)
  minMinutes: number;
  indoor: boolean;
  xp: number;
}

export const QUEST_TYPES: QuestType[] = [
  {
    code: "EXPLORE",
    letter: "E",
    emoji: "🧭",
    name: "골목 탐험",
    summary: "지도 앱을 끄고 처음 걷는 골목을 탐험해요.",
    example: "지도 앱 끄고 10분 걷기 → 가장 오래돼 보이는 간판 사진 찍기",
    sources: [{ kind: "category", code: "AT4" }],
    localOnly: false,
    minCost: 0,
    typicalCost: 0,
    minMinutes: 30,
    indoor: false,
    xp: 30,
  },
  {
    code: "LOCAL",
    letter: "L",
    emoji: "🏪",
    name: "동네 가게",
    summary: "프랜차이즈가 아닌 동네 가게에서 사장님 추천을 받아 봐요.",
    example: "사장님 추천 메뉴 주문하고 추천 이유 들어 보기",
    sources: [
      { kind: "category", code: "FD6" },
      { kind: "category", code: "CE7" },
    ],
    localOnly: true,
    minCost: 5000,
    typicalCost: 10000,
    minMinutes: 30,
    indoor: true,
    xp: 40,
  },
  {
    code: "COLOR",
    letter: "C",
    emoji: "🎨",
    name: "컬러 헌트",
    summary: "오늘의 색을 정해 동네에서 그 색 물건을 찾아 찍어요.",
    example: "오늘의 색 물건 5개 찾아 사진 찍기",
    sources: [],
    localOnly: false,
    minCost: 0,
    typicalCost: 0,
    minMinutes: 30,
    indoor: false,
    xp: 25,
  },
  {
    code: "FIRST",
    letter: "F",
    emoji: "✨",
    name: "처음 해 보기",
    summary: "한 번도 안 가 본 문화 공간에서 새로운 장르를 경험해요.",
    example: "안 본 장르의 전시·공연 하나 보기",
    sources: [{ kind: "category", code: "CT1" }],
    localOnly: false,
    minCost: 0,
    typicalCost: 10000,
    minMinutes: 60,
    indoor: true,
    xp: 50,
  },
  {
    code: "SOLO",
    letter: "S",
    emoji: "🧘",
    name: "혼자 하기",
    summary: "혼자만의 시간을 천천히 보내는 퀘스트예요.",
    example: "창가 자리에서 30분 동안 폰 없이 관찰 메모 쓰기",
    sources: [{ kind: "category", code: "CE7" }],
    localOnly: true,
    minCost: 4000,
    typicalCost: 6000,
    minMinutes: 30,
    indoor: true,
    xp: 30,
  },
  {
    code: "DUO",
    letter: "D",
    emoji: "🤝",
    name: "같이 하기",
    summary: "함께 간 사람과 서로를 위해 골라 주는 퀘스트예요.",
    example: "서로의 메뉴를 대신 골라 주고, 서로 사진 찍어 주기",
    sources: [
      { kind: "category", code: "FD6" },
      { kind: "category", code: "CE7" },
      { kind: "category", code: "AT4" },
    ],
    localOnly: true,
    minCost: 8000,
    typicalCost: 15000,
    minMinutes: 30,
    indoor: false,
    xp: 40,
  },
  {
    code: "INDOOR",
    letter: "I",
    emoji: "🌧",
    name: "실내 퀘스트",
    summary: "비가 와도 할 수 있는 실내 퀘스트예요.",
    example: "서점에서 표지만 보고 책 한 권 고르기",
    sources: [
      { kind: "keyword", query: "서점" },
      { kind: "category", code: "CT1" },
    ],
    localOnly: false,
    minCost: 0,
    typicalCost: 5000,
    minMinutes: 30,
    indoor: true,
    xp: 30,
  },
  {
    code: "SMALL",
    letter: "Z",
    emoji: "💸",
    name: "0원 퀘스트",
    summary: "돈을 쓰지 않고 동네를 새롭게 보는 퀘스트예요.",
    example: "동네 공원 벤치 3곳에 앉아 보고 최애 벤치 고르기",
    sources: [{ kind: "keyword", query: "공원" }],
    localOnly: false,
    minCost: 0,
    typicalCost: 0,
    minMinutes: 30,
    indoor: false,
    xp: 20,
  },
];

export const TYPE_BY_CODE = new Map(QUEST_TYPES.map((t) => [t.code, t]));
export const TYPE_BY_LETTER = new Map(QUEST_TYPES.map((t) => [t.letter, t]));

export const COMPANIONS = ["혼자", "친구", "연인", "가족"] as const;
export const MOODS = ["차분", "활동", "새로움", "맛"] as const;
export type Companion = (typeof COMPANIONS)[number];
export type Mood = (typeof MOODS)[number];

// Mood weights: matching types are three times more likely.
export const MOOD_FAVORITES: Record<Mood, QuestTypeCode[]> = {
  차분: ["SOLO", "INDOOR"],
  활동: ["EXPLORE", "COLOR"],
  새로움: ["FIRST", "LOCAL"],
  맛: ["LOCAL", "DUO"],
};

// Chain brand names excluded from local-only quests.
export const FRANCHISE_NAMES = [
  "스타벅스", "이디야", "투썸", "메가MGC", "메가커피", "컴포즈", "빽다방", "할리스", "폴바셋",
  "커피빈", "탐앤탐스", "엔제리너스", "파스쿠찌", "더벤티", "매머드", "공차", "배스킨", "던킨",
  "파리바게뜨", "뚜레쥬르", "맥도날드", "버거킹", "롯데리아", "KFC", "맘스터치", "서브웨이",
  "노브랜드버거", "본죽", "김밥천국", "교촌", "BBQ", "bhc", "굽네", "네네치킨", "도미노",
  "피자헛", "파파존스", "아웃백", "빕스", "역전할머니", "한신포차", "홍콩반점", "새마을식당",
  "백채김치찌개", "신전떡볶이", "엽기떡볶이", "명랑핫도그", "설빙", "요거프레소", "카페봄봄",
];

export const COLORS = [
  { name: "빨강", hint: "우체통, 소화전, 간판 글자" },
  { name: "주황", hint: "공사 표지판, 귤, 버스" },
  { name: "노랑", hint: "점자 블록, 택시, 꽃" },
  { name: "초록", hint: "비상구 표시, 화분, 대문" },
  { name: "파랑", hint: "버스, 표지판, 창틀" },
  { name: "보라", hint: "꽃, 간판, 우산" },
  { name: "분홍", hint: "간판, 꽃, 포장지" },
  { name: "하양", hint: "구름, 페인트 글씨, 고양이" },
];
