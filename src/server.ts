// Streamable HTTP MCP server (stateless). Serves POST /mcp; GET /health for checks.

import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { KakaoPlaceSearch } from "./kakao.js";
import { Signer } from "./codes.js";
import { QuestEngine } from "./engine.js";
import { registerTools } from "./tools.js";

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const PORT = envInt("PORT", 8000);
const RATE_PER_MIN = envInt("RATE_LIMIT_PER_MIN", 300);
const MAX_BODY = 64 * 1024;

const secret = process.env.QUEST_SIGNING_SECRET ?? "";
const kakaoKey = (process.env.KAKAO_REST_API_KEY ?? "").trim();
const dailyCap = envInt("KAKAO_DAILY_CAP", 5000);

// Global per-minute request limit to protect the daily Kakao quota.
let windowStart = Date.now();
let windowCount = 0;
function allowRequest(): boolean {
  const now = Date.now();
  if (now - windowStart >= 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  windowCount += 1;
  return windowCount <= RATE_PER_MIN;
}

const signer = new Signer(secret); // throws if the secret is missing or short
if (!kakaoKey) console.warn("[side-quest] KAKAO_REST_API_KEY is empty; quests will run without place search");
const engine = new QuestEngine(new KakaoPlaceSearch(kakaoKey, dailyCap), signer);

function buildServer(): McpServer {
  const server = new McpServer({ name: "side-quest", version: "1.0.0" });
  registerTools(server, engine);
  return server;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        req.removeAllListeners("data");
        req.resume();
        reject(new Error("too_large"));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined);
      } catch {
        reject(new Error("bad_json"));
      }
    });
    req.on("error", reject);
  });
}

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: "2.0", error: { code, message }, id: null });

const http = createServer(async (req, res) => {
  const path = (req.url ?? "/").split("?")[0].replace(/\/+$/, "") || "/";

  if (req.method === "GET" && (path === "/health" || path === "/healthz")) {
    sendJson(res, 200, { status: "ok" });
    return;
  }
  if (path !== "/mcp" && path !== "/") {
    sendJson(res, 404, { error: "not_found" });
    return;
  }
  if (req.method !== "POST") {
    // Stateless server: no standalone SSE stream or session deletion.
    res.setHeader("Allow", "POST");
    sendJson(res, 405, jsonRpcError(-32000, "Method not allowed."));
    return;
  }

  if (!allowRequest()) {
    sendJson(res, 429, jsonRpcError(-32000, "Too many requests. Try again in a minute."));
    return;
  }

  let body: unknown;
  try {
    body = await readBody(req);
  } catch (e) {
    const tooLarge = (e as Error).message === "too_large";
    if (!res.headersSent) sendJson(res, tooLarge ? 413 : 400, jsonRpcError(-32700, tooLarge ? "Request too large." : "Parse error."));
    return;
  }

  if (Array.isArray(body)) {
    sendJson(res, 400, jsonRpcError(-32600, "Batch requests are not supported."));
    return;
  }
  // Responses are always JSON; accept clients that only list application/json.
  const accept = String(req.headers.accept ?? "");
  if (!accept.includes("text/event-stream") || !accept.includes("application/json")) {
    req.headers.accept = "application/json, text/event-stream";
  }

  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (e) {
    console.error("[side-quest] request failed:", (e as Error).name);
    if (!res.headersSent) sendJson(res, 500, jsonRpcError(-32603, "Internal server error."));
  }
});

http.requestTimeout = 30_000;
http.listen(PORT, "0.0.0.0", () => {
  console.log(`[side-quest] MCP server listening on :${PORT} (POST /mcp)`);
});

const shutdown = () => http.close(() => process.exit(0));
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
