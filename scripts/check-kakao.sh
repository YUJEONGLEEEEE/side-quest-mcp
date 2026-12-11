#!/usr/bin/env bash
# Verifies the Kakao REST API key in .env without printing it.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY=$(grep -E '^KAKAO_REST_API_KEY=' .env | cut -d= -f2- | tr -d '[:space:]"'"'")
if [ -z "$KEY" ]; then echo "KAKAO_REST_API_KEY is empty in .env"; exit 1; fi
echo "key length: ${#KEY}"
for Q in "망원역" "성수역"; do
  OUT=$(curl -s -w '\n%{http_code}' -G "https://dapi.kakao.com/v2/local/search/keyword.json" \
    --data-urlencode "query=$Q" --data-urlencode "size=1" -H "Authorization: KakaoAK $KEY")
  CODE=$(echo "$OUT" | tail -n1); BODY=$(echo "$OUT" | sed '$d')
  echo "[$Q] HTTP $CODE"
  echo "$BODY" | python3 -c 'import sys,json
d=json.load(sys.stdin)
if "documents" in d and d["documents"]:
    p=d["documents"][0]; print("  ->",p["place_name"],p["x"],p["y"],p["place_url"])
else: print("  ->",{k:d.get(k) for k in ("code","msg","errorType","message")})'
done
