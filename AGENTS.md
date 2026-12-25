This is a Blood package (`package.blood` + `.blood` files).
Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Iterate with `blood test src/`; finish with `blood check src/` and `blood lint src/` (currently 56 tests).
Build the browser module with:
`blood build tactics-blood --emit cdylib --target wasm32-unknown-unknown -o tactics.wasm`
and run `node tests/wasm_smoke.mjs` after changes to the ABI or renderer.

Write Blood code, tooling and configuration in Blood (no new `.sh`, `.ps1` or `.py`); zero `unsafe`.
The browser host (`web/tactics.js`, `index.html`, `css/`, `img/`) and `tests/wasm_smoke.mjs` are the web/test layer.
