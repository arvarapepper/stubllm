import { readFile } from "node:fs/promises";

export type Fixture = {
  id: string;
  match: string;
  response: string;
  chunks: string[];
};

export type Match = {
  fixture: Fixture;
  strategy: "exact" | "prefix" | "wildcard";
};

export function splitResponse(response: string): string[] {
  const words = response.split(" ");
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 4) {
    const piece = words.slice(i, i + 4).join(" ");
    chunks.push(i + 4 < words.length ? `${piece} ` : piece);
  }
  return chunks.length > 0 ? chunks : [response];
}

export function parseFixtures(text: string): Fixture[] {
  const fixtures: Fixture[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === "" || line.startsWith("#")) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Error(`line ${i + 1}: invalid JSON`);
    }
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error(`line ${i + 1}: expected an object`);
    }
    const record = raw as Record<string, unknown>;
    const id = record.id;
    const match = record.match;
    const response = record.response;
    if (typeof id !== "string" || id.length === 0) throw new Error(`line ${i + 1}: missing id`);
    if (typeof match !== "string" || match.length === 0) throw new Error(`line ${i + 1}: missing match`);
    if (typeof response !== "string" || response.length === 0) {
      throw new Error(`line ${i + 1}: missing response`);
    }
    if (seen.has(id)) throw new Error(`line ${i + 1}: duplicate id "${id}"`);
    seen.add(id);
    const chunks = record.chunks;
    if (chunks !== undefined && (!Array.isArray(chunks) || chunks.some((c) => typeof c !== "string"))) {
      throw new Error(`line ${i + 1}: chunks must be an array of strings`);
    }
    fixtures.push({
      id,
      match,
      response,
      chunks: Array.isArray(chunks) && chunks.length > 0 ? (chunks as string[]) : splitResponse(response),
    });
  }
  if (fixtures.length === 0) throw new Error("fixtures: no records found");
  return fixtures;
}

function pickLonger(current: Fixture | null, candidate: Fixture): Fixture {
  if (current === null) return candidate;
  if (candidate.match.length > current.match.length) return candidate;
  if (candidate.match.length === current.match.length && candidate.id < current.id) return candidate;
  return current;
}

export function matchFixture(fixtures: Fixture[], prompt: string): Match | null {
  let exact: Fixture | null = null;
  let prefix: Fixture | null = null;
  let wildcard: Fixture | null = null;
  for (const fixture of fixtures) {
    if (fixture.match === "*") {
      wildcard = pickLonger(wildcard, fixture);
    } else if (fixture.match === prompt) {
      exact = pickLonger(exact, fixture);
    } else if (prompt.startsWith(fixture.match)) {
      prefix = pickLonger(prefix, fixture);
    }
  }
  if (exact !== null) return { fixture: exact, strategy: "exact" };
  if (prefix !== null) return { fixture: prefix, strategy: "prefix" };
  if (wildcard !== null) return { fixture: wildcard, strategy: "wildcard" };
  return null;
}

export async function loadFixtures(path: string): Promise<Fixture[]> {
  const text = await readFile(path, "utf8");
  return parseFixtures(text);
}
