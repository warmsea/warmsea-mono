# Reef ownership

Read README.md for public exports, invariants, example, and acceptance commands. Keep `@warmsea/reef` strictly zero-dependency, `"sideEffects": false`, and free of `node:*` imports so it remains isomorphic across Node and browsers. Do not introduce Octo, HTTP, Vue, config-file, or dynamic-ESM loader logic into this package. Keep `tests/package.test.mjs` verifying both zero `node:*` imports and packed tarball consumption.
