# InnKeeper

Read `docs/architecture.md` before changing code, `docs/work-split.md` for who
owns which paths, and `docs/SIGNOFF.md` for what a change must pass.

The rule that outranks the others: the server never stores, logs or can recover
what a user writes. Wrap anything private in `inn_protocol::Private`, and add new
routes to `server/tests/privacy.rs`.

The repository is public. Fixtures, screenshots and examples use made-up,
safe-for-work text.

## Commands

```
cargo fmt && cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace        # also rewrites web/src/protocol: commit the result
scripts/build-wasm.sh         # needed once before the web commands
node scripts/get-models.mjs   # the same, downloads 23 MB
cd web && npm ci
npm run check && npm test && npm run build
npm run e2e                   # real server and browser. CHROMIUM_PATH picks an installed browser
```

To work on screens, run `cargo run -p innkeeper-server` and `npm run dev` (or
`npm run dev:admin`) side by side. Requests that change something are refused
unless they come from `INNKEEPER_ORIGIN`, so start the server with
`INNKEEPER_ORIGIN=http://localhost:5173` (5174 for admin).

## Conventions

- Shared Rust crates do no input or output.
- Never use `{@html}` in Svelte. `npm run check` refuses it.
- Handlers return `ApiError` with a fixed code. Never build error text from input.
- SQL is a fixed string with bound values. Name migrations by the
  real date and time to the second: two with the same number stop the server.
- Pin GitHub Actions and base images by hash.
