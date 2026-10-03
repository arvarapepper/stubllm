# stubllm

Local prompt tests drift because hosted models answer differently on every run.
stubllm replays a fixed set of responses over HTTP so assertions can
target exact text, chunk boundaries, and error paths.

## What it does

- Reads fixtures from a JSONL file, one record per line: `id`, `match`, `response`, optional `chunks`.
- Matches in a fixed order: exact prompt, then the longest prefix, then the `*` wildcard.
- Serves `POST /v1/completions` as JSON and `POST /v1/stream` as server-sent events.
- Reports `GET /health` and `GET /fixtures` for harness smoke checks.
- Refuses unknown routes with 404, non-POST with 405, and unmatched prompts with 422.

## Usage

```sh
node --experimental-strip-types src/cli.ts --port 8787 --fixtures fixtures.jsonl
curl -s localhost:8787/v1/completions -d '{"prompt":"hello"}'
```

Sample fixture line:

```json
{"id":"greet","match":"hello","response":"hi there","chunks":["hi ","there"]}
```

## Caveats

- Matching is byte-for-byte; no tokenisation, temperature, or sampling is simulated.
- The server holds fixtures in memory, so edits need a restart.
- Only the `prompt` field is read; chat-style payloads return 400.

## Tests

```sh
node --test --experimental-strip-types tests/
```
