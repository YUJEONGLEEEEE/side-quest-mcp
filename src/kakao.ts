// Kakao Local API client with in-memory cache, daily call cap and timeout.
// Only place keywords and coordinates are sent; no personal data.

export interface Place {
  name: string;
  category: string;
  address: string;
  x: number; // longitude
  y: number; // latitude
  url: string;
  distance: number | null; // meters from the search center
}

export interface PlaceSearch {
  findLocation(query: string): Promise<Place | null>;
  searchCategory(code: string, x: number, y: number, radius: number): Promise<Place[]>;
  searchKeyword(query: string, x: number, y: number, radius: number): Promise<Place[]>;
}

export class PlaceSearchError extends Error {}

interface KakaoDoc {
  place_name: string;
  category_name: string;
  road_address_name: string;
  address_name: string;
  x: string;
  y: string;
  place_url: string;
  distance?: string;
}

const BASE = "https://dapi.kakao.com/v2/local/search";
const TIMEOUT_MS = 4000;
const CACHE_MAX = 3000;

function kstDay(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export class KakaoPlaceSearch implements PlaceSearch {
  private cache = new Map<string, Place[]>();
  private cacheDay = kstDay();
  private callsToday = 0;

  constructor(
    private readonly apiKey: string,
    private readonly dailyCap: number,
  ) {}

  private rollDay(): void {
    const today = kstDay();
    if (today !== this.cacheDay) {
      this.cacheDay = today;
      this.cache.clear();
      this.callsToday = 0;
    }
  }

  private async request(path: string, params: Record<string, string>): Promise<Place[]> {
    this.rollDay();
    const qs = new URLSearchParams(params).toString();
    const key = `${path}?${qs}`;
    const hit = this.cache.get(key);
    if (hit) return hit;

    if (!this.apiKey) throw new PlaceSearchError("no api key");
    if (this.callsToday >= this.dailyCap) throw new PlaceSearchError("daily cap reached");
    this.callsToday += 1;

    const res = await fetch(`${BASE}/${path}?${qs}`, {
      headers: { Authorization: `KakaoAK ${this.apiKey}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((e: unknown) => {
      throw new PlaceSearchError(`network: ${(e as Error).name}`);
    });
    if (!res.ok) throw new PlaceSearchError(`http ${res.status}`);
    const body = (await res.json()) as { documents?: KakaoDoc[] };
    const places = (body.documents ?? []).map(toPlace);

    if (this.cache.size >= CACHE_MAX) this.cache.clear();
    this.cache.set(key, places);
    return places;
  }

  async findLocation(query: string): Promise<Place | null> {
    const list = await this.request("keyword.json", { query, size: "1" });
    return list[0] ?? null;
  }

  searchCategory(code: string, x: number, y: number, radius: number): Promise<Place[]> {
    return this.request("category.json", {
      category_group_code: code,
      x: String(x),
      y: String(y),
      radius: String(radius),
      sort: "distance",
      size: "15",
    });
  }

  searchKeyword(query: string, x: number, y: number, radius: number): Promise<Place[]> {
    return this.request("keyword.json", {
      query,
      x: String(x),
      y: String(y),
      radius: String(radius),
      sort: "distance",
      size: "15",
    });
  }
}

function toPlace(d: KakaoDoc): Place {
  const dist = d.distance ? Number(d.distance) : NaN;
  return {
    name: d.place_name,
    category: d.category_name,
    address: d.road_address_name || d.address_name,
    x: Number(d.x),
    y: Number(d.y),
    url: d.place_url,
    distance: Number.isFinite(dist) ? dist : null,
  };
}
