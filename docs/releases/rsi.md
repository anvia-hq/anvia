# RSI npm bootstrap

On December 2, 2026, the maintainer requested a one-time npm bootstrap for `@anvia/rsi` and
completed npm web login and publication MFA. The bootstrap followed the
[Azure precedent](./v1.md#first-azure-release) and [Jev precedent](./jev.md).

`@anvia/rsi@0.0.0-bootstrap.0` was published publicly under the `bootstrap` tag from a temporary
directory outside the workspace. It contains only package metadata, a README, the MIT license,
and an empty ESM entrypoint. It has no dependencies or RSI implementation. Do not use this
version in applications; `@anvia/rsi` ([package guide](../packages/rsi.md)) ships through the
normal Changesets release process.

npm initially exposed its temporary `0.0.0-stage` holding version while processing the upload.
The bootstrap version subsequently became available, with registry SHA-1
`eff5767857f6873732cba35cfa1fb648bfb79e02`, matching the reviewed tarball. Both `latest` and
`bootstrap` point to `0.0.0-bootstrap.0`; the first functional stable release will advance `latest`.

## Trusted publisher

The following configuration was created and verified through `npm trust list`:

| Setting           | Value                                  |
| ----------------- | -------------------------------------- |
| Provider          | GitHub Actions                         |
| Repository        | `anvia-hq/anvia`                       |
| Workflow filename | `release.yml`                          |
| Environment       | `npm-publish`                          |
| Permissions       | `npm publish` and `npm stage publish`  |
| Configuration ID  | `25f2414e-22aa-4651-a6d4-c1f8dd701bc5` |

The creation command requested `--allow-publish`; npm also granted staged publishing:

```sh
npm trust github @anvia/rsi --repository anvia-hq/anvia --file release.yml --environment npm-publish --allow-publish --yes
npm trust list @anvia/rsi --json
```

The configuration is **pending validation** until its first successful OIDC publish through
`.github/workflows/release.yml`. If npm's pending-validation window expires before the first
workflow release, recreate the trusted publisher configuration following
[npm's trusted-publisher guidance](https://docs.npmjs.com/trusted-publishers/).

All subsequent publication uses `.github/workflows/release.yml` and its `npm-publish` environment.
Merge the generated Version Packages pull request, verify the release plan, and dispatch the
stable workflow from `main`. No release workflow was dispatched during bootstrap.
