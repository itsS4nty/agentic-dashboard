# payment-terminal

Payment software that runs on the shops' payment terminals.

- `src/terminal.ts` — the terminal's state machine: `idle → processing → idle`.
  There is only one payment at a time; if another arrives while one is in progress, it answers
  "Terminal busy".
- `src/protocol.ts` — protocol with the card reader, plus a simulated reader with
  latency for the tests.
- `test/` — tests with `node:test`.

## Tests

```sh
node --import tsx --test test/*.test.ts
```

## Versions

The released version is the one in `package.json`. Devices deploys each new version to the
shops' payment terminals.
