import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import type { Fixture } from "./fixtures.ts";
import { matchFixture } from "./fixtures.ts";

export type StubOptions = {
  fixtures: Fixture[];
  latencyMs?: number;
  chunkDelayMs?: number;
};

const MAX_BODY_BYTES = 1_048_576;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body exceeds 1 MiB"));
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

export function extractPrompt(body: string): string {
  if (body.trim() === "") throw new Error("empty body");
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error("body must be JSON");
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("body must be a JSON object");
  }
  const prompt = (payload as Record<string, unknown>).prompt;
  if (typeof prompt !== "string" || prompt.trim() === "") {
    throw new Error("prompt must be a non-empty string");
  }
  return prompt;
}

async function streamFixture(res: ServerResponse, fixture: Fixture, chunkDelayMs: number): Promise<void> {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  for (const chunk of fixture.chunks) {
    res.write(`data: ${JSON.stringify({ id: fixture.id, delta: chunk })}\n\n`);
    if (chunkDelayMs > 0) await sleep(chunkDelayMs);
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  fixtures: Fixture[],
  latencyMs: number,
  chunkDelayMs: number,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://stub.invalid");
  if (req.method === "GET" && url.pathname === "/health") {
    sendJson(res, 200, { status: "ok", fixtures: fixtures.length });
    return;
  }
  if (req.method === "GET" && url.pathname === "/fixtures") {
    sendJson(res, 200, { fixtures: fixtures.map(({ id, match }) => ({ id, match })) });
    return;
  }
  if (url.pathname !== "/v1/completions" && url.pathname !== "/v1/stream") {
    sendJson(res, 404, { error: { code: "not_found", message: `no route for ${url.pathname}` } });
    return;
  }
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    sendJson(res, 405, { error: { code: "method_not_allowed", message: "use POST" } });
    return;
  }
  let body: string;
  try {
    body = await readBody(req);
  } catch (error) {
    sendJson(res, 413, { error: { code: "payload_too_large", message: (error as Error).message } });
    return;
  }
  let prompt: string;
  try {
    prompt = extractPrompt(body);
  } catch (error) {
    sendJson(res, 400, { error: { code: "bad_request", message: (error as Error).message } });
    return;
  }
  const match = matchFixture(fixtures, prompt);
  if (match === null) {
    sendJson(res, 422, { error: { code: "no_fixture", message: "no fixture matched the prompt" } });
    return;
  }
  if (latencyMs > 0) await sleep(latencyMs);
  if (url.pathname === "/v1/stream") {
    await streamFixture(res, match.fixture, chunkDelayMs);
    return;
  }
  sendJson(res, 200, {
    id: `stub-${match.fixture.id}`,
    object: "text_completion",
    model: "stub-llm",
    strategy: match.strategy,
    choices: [{ index: 0, text: match.fixture.response, finish_reason: "stop" }],
  });
}

export function createStubServer(options: StubOptions): Server {
  const latencyMs = options.latencyMs ?? 0;
  const chunkDelayMs = options.chunkDelayMs ?? 0;
  return createServer((req, res) => {
    void handle(req, res, options.fixtures, latencyMs, chunkDelayMs).catch((error: unknown) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, 500, { error: { code: "internal", message: String(error) } });
    });
  });
}
