import { pathToFileURL } from "node:url";

import { loadFixtures } from "./fixtures.ts";
import { createStubServer } from "./server.ts";

export type CliOptions = {
  port: number;
  host: string;
  fixtures: string;
  latency: number;
};

export class UsageRequested extends Error {}

export const USAGE = [
  "usage: stubllm --fixtures <path> [options]",
  "",
  "  --fixtures <path>   JSONL file of canned responses (required)",
  "  --port <n>          listen port, 0 picks a free one (default 8787)",
  "  --host <addr>       bind address (default 127.0.0.1)",
  "  --latency <ms>      fixed delay before every response (default 0)",
  "  --help              print this text",
].join("\n");

function requireValue(flag: string, value: string | undefined): string {
  if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

function toInteger(flag: string, value: string, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${flag} must be an integer in ${min}..${max}`);
  }
  return parsed;
}

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { port: 8787, host: "127.0.0.1", fixtures: "", latency: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    switch (flag) {
      case "--help":
      case "-h":
        throw new UsageRequested();
      case "--fixtures":
        options.fixtures = requireValue(flag, argv[i + 1]);
        i += 1;
        break;
      case "--port":
        options.port = toInteger(flag, requireValue(flag, argv[i + 1]), 0, 65535);
        i += 1;
        break;
      case "--host":
        options.host = requireValue(flag, argv[i + 1]);
        i += 1;
        break;
      case "--latency":
        options.latency = toInteger(flag, requireValue(flag, argv[i + 1]), 0, 60000);
        i += 1;
        break;
      default:
        throw new Error(`unknown flag: ${flag}`);
    }
  }
  if (options.fixtures === "") throw new Error("--fixtures is required");
  return options;
}

export async function main(argv: string[]): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageRequested) {
      console.log(USAGE);
      return 0;
    }
    console.error(`stubllm: ${(error as Error).message}`);
    console.error(USAGE);
    return 2;
  }
  const fixtures = await loadFixtures(options.fixtures);
  const server = createStubServer({ fixtures, latencyMs: options.latency });
  await new Promise<void>((resolve) => server.listen(options.port, options.host, resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : options.port;
  console.log(`stubllm listening on http://${options.host}:${port} with ${fixtures.length} fixtures`);
  return new Promise<number>((resolve) => {
    const shutdown = (): void => {
      server.close(() => resolve(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
