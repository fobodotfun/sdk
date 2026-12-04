# Releasing @fobo/sdk

The package is the partner API's client, and its types (`src/types.ts`) are the API's contract: the site answers in
them (`apps/web` `lib/partnerTokenRules.ts` and the rest). So the API and the package change in the same commit, in
fobo.fun's own repository. github.com/fobodotfun/sdk is the public copy of this folder, pushed from there
(`pnpm sdk:mirror`): changes are made there, never in the copy. The commands below run there.

## What version

- **Patch** (1.0.x): a fix that changes no types and no behaviour a caller relies on.
- **Minor** (1.x.0): the API gained something. A new endpoint gets a method, a new field joins a type, a new optional
  parameter joins a request.
- **Major** (x.0.0): something a caller's code relies on changed or went: a field renamed, removed or retyped, a
  method's arguments changed, an error thrown differently. Avoid these: add beside the old thing instead.

## Checks

```sh
pnpm --filter @fobo/sdk typecheck
pnpm --filter @fobo/sdk test            # the client against a stand-in fetch
pnpm --filter @fobo/web test            # lib/partnerSdk.test.ts: its requests against the routes' own readers
pnpm --filter @fobo/sdk release:check   # the build, publint and the types' resolution, on the packed tarball
```

Then against a running API, every endpoint read and each answer held field by field to the types:

```sh
FOBO_API_KEY=fpk_… FOBO_API_URL=http://localhost:3000/api/v1 pnpm --filter @fobo/sdk e2e
```

- Without `FOBO_API_URL` it reads production (read-only).
- With `FOBO_E2E_CREATOR=0x…` it also asks for a launch for that wallet. Local only: a launch that is asked for holds
  its ticker and counts against the partner's caps, sent or not.

## Publish

1. Set the version in `package.json` and `src/version.ts` (a test holds the two together) and add it to `CHANGELOG.md`.
2. Run the checks above.
3. `pnpm --filter @fobo/sdk publish --access public` from a login that may publish to the `fobo` org on npm. Publish
   with pnpm, never npm: pnpm swaps in the built files (`publishConfig`), npm would ship the source paths.

4. `pnpm sdk:mirror` from the commit that was published, so the public copy matches the release.

A published version can't be replaced. Fix it, release the next patch, and mark the bad one:
`npm deprecate @fobo/sdk@1.0.0 "use 1.0.1"`.

The README has no relative links (npmjs.com can't follow them).
