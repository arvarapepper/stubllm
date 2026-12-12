import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { parseArgs } from "../src/cli.ts";
import { matchFixture, parseFixtures } from "../src/fixtures.ts";
import { createStubServer, extractPrompt } from "../src/server.ts";

const SAMPLE = [
  '{"id":"greet","match":"hello","response":"hi there friend"}',
  '{"id":"exact","match":"hello world","response":"exact hit"}',
  '{"id":"summary","match":"summarise:","response":"short summary","chunks":["short ","summary"]}',
  '{"id":"any","match":"*","response":"fallback text"}',
].join("\n");

test("parseFixtures keeps order and derives chunks", () => {
  const fixtures = parseFixtures(SAMPLE);
  assert.equal(fixtures.length, 4);
  assert.deepEqual(fixtures[2].chunks, ["short ", "summary"]);
  assert.equal(fixtures[0].chunks.join(""), "hi there friend");
});

test("parseFixtures rejects duplicate ids and blank fields", () => {
  assert.throws(
    () => parseFixtures('{"id":"a","match":"x","response":"y"}\n{"id":"a","match":"z","response":"w"}'),
    /duplicate id/,
  );
  assert.throws(() => parseFixtures('{"id":"a","match":"","response":"y"}'), /missing match/);
  assert.throws(() => parseFixtures(""), /no records/);
});

test("matchFixture prefers exact then longest prefix then wildcard", () => {
  const fixtures = parseFixtures(SAMPLE);
  assert.equal(matchFixture(fixtures, "hello world")?.fixture.id, "exact");
  assert.equal(matchFixture(fixtures, "hello there")?.fixture.id, "greet");
  assert.equal(matchFixture(fixtures, "unrelated")?.fixture.id, "any");
  const strict = fixtures.filter((fixture) => fixture.match !== "*");
  assert.equal(matchFixture(strict, "unrelated"), null);
});

test("extractPrompt validates the request body", () => {
  assert.equal(extractPrompt('{"prompt":"hi"}'), "hi");
  assert.throws(() => extractPrompt(""), /empty body/);
  assert.throws(() => extractPrompt("{}"), /prompt/);
  assert.throws(() => extractPrompt("[]"), /JSON object/);
});

test("parseArgs reads flags and rejects unknown ones", () => {
  const options = parseArgs(["--fixtures", "f.jsonl", "--port", "9000"]);
  assert.equal(options.port, 9000);
  assert.throws(() => parseArgs(["--nope"]), /unknown flag/);
  assert.throws(() => parseArgs([]), /--fixtures is required/);
});

async function withServer(run: (base: string) => Promise<void>): Promise<void> {
  const server = createStubServer({ fixtures: parseFixtures(SAMPLE) });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("server answers health and completions", async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok", fixtures: 4 });

    const completion = await fetch(`${base}/v1/completions`, {
      method: "POST",
      body: JSON.stringify({ prompt: "hello world" }),
    });
    const payload = (await completion.json()) as { choices: { text: string }[]; strategy: string };
    assert.equal(payload.strategy, "exact");
    assert.equal(payload.choices[0].text, "exact hit");
  });
});

test("server streams chunks and reports misses", async () => {
  await withServer(async (base) => {
    const stream = await fetch(`${base}/v1/stream`, {
      method: "POST",
      body: JSON.stringify({ prompt: "summarise: doc" }),
    });
    const body = await stream.text();
    const frames = body
      .split("\n\n")
      .filter((frame) => frame.startsWith("data: "))
      .map((frame) => frame.slice(6));
    assert.deepEqual(frames, [
      '{"id":"summary","delta":"short "}',
      '{"id":"summary","delta":"summary"}',
      "[DONE]",
    ]);

    const wildcard = await fetch(`${base}/v1/completions`, {
      method: "POST",
      body: JSON.stringify({ prompt: "nothing known" }),
    });
    assert.equal(wildcard.status, 200);
    const wildcardPayload = (await wildcard.json()) as { strategy: string };
    assert.equal(wildcardPayload.strategy, "wildcard");

    const bad = await fetch(`${base}/v1/completions`, { method: "GET" });
    assert.equal(bad.status, 405);

    const unknown = await fetch(`${base}/nope`);
    assert.equal(unknown.status, 404);
  });
});
