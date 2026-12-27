# Marina Ecosystem

Marina is an **own-first, MIT-licensed** MCP host and agent platform. The ecosystem is designed around metadata-only adapter manifests, clean-room built-in adapters, portable profiles and a small Plugin SDK so contributors can extend Marina without bundling third-party source.

## Building blocks

| Layer | Location | Purpose |
|---|---|---|
| Built-in own adapters | `src/own/` + `adapters/*.json` | MIT clean-room implementations (filesystem, LSP, semantic, Spec Kit, Git, GitHub, web, DBs, etc.) |
| External adapter manifests | `adapters/*.json` | Metadata-only launchers for user-installed npm/PyPI/remote MCP servers |
| Local catalog | `$MARINA_HOME/catalog/manifests/*.json` | Community / local / verified manifests added with `marina catalog add`; loaded by the router alongside built-ins |
| Plugin SDK | `src/pluginSdk.js` | `defineTool`, `defineAdapter`, `validateAdapter`, `testAdapter`, `validateManifest`, `scaffoldAdapterProject` |
| Portable profile bundles | `src/bundles.js` | Secret-free export/import of adapter profile + policy/mode/prompts/dashboard prefs with content hash and optional Ed25519 publisher signatures |
| Remote catalog | `src/catalogRemote.js` | Explicit opt-in HTTPS catalog sync, cache, validation and manual local install |
| Publisher signing | `src/signing.js` | Ed25519 manifest signing, trusted public-key store, verification statuses |
| Resource packs | `src/packs.js` + `src/packRemote.js` | `marina.pack/v1` skill + prompt packs with hash/signature verification, isolated `$MARINA_HOME/packs` installation, and opt-in remote pack-catalog sync/install |
| Dashboard APIs | `GET /api/catalog`, `/api/catalog/:id`, `/api/catalog/validate`, `/api/catalog/outdated`, `/api/catalog/remote`, `/api/ecosystem`, `/api/ecosystem/health`, `/api/ecosystem/trusted-keys`, `/api/packs`, `/api/packs/:id`, `/api/packs/outdated`, `/api/packs/remote`; `POST /api/catalog/sync`, `POST /api/packs/sync`, `POST /api/ecosystem/trusted-keys`, `POST /api/ecosystem/trusted-keys/remove`, `POST /api/catalog/:id/upgrade`, `POST /api/catalog/:id/install-remote`, `POST /api/packs/:id/upgrade`, `POST /api/packs/:id/install-remote`, `POST /api/packs/:id/remove`, `POST /api/catalog/:id/remove` (local manifests only), `POST /api/ecosystem/upgrade-all` (batch `{ refresh }` upgrades with per-item results), `POST /api/bundles/inspect`, `POST /api/bundles/import-preview` (dry-run) | Catalog discovery, ecosystem/pack/trust health, doctor report, pack integrity reports, outdated/upgrade, cached remote browse/install, confirmed remote cache sync, bundle inspect/preview, and trust/pack actions for UI/tools |
| Ecosystem doctor | `src/ecosystemDoctor.js` | Read-only health report across config, catalog validation, installed-pack integrity, trusted keys, and remote catalog/pack sync state (`marina ecosystem doctor`, `GET /api/ecosystem/health`, dashboard Run doctor) |
| Dashboard UI | `src/dashboardPage.js` (Runtime → Ecosystem & packs) | Catalog browser with search/signature/tier filters, manifest details, confirmed Upgrade and confirmed remote Install (remote-only rows), catalog validation, confirmed **Sync remote** action (refreshes configured remote catalogs via the sync APIs; nothing auto-installs), installed packs table with Verify + confirmed Upgrade/Remove and update badge, cached remote pack catalog with confirmed Install, trusted publisher keys with PEM trust form and confirmed Remove, ecosystem doctor modal, profile bundles paste-box with Inspect + dry-run import Preview (no writes; apply via CLI) |

## Trust tiers

| Tier | Meaning |
|---|---|
| `own` | Built-in MIT clean-room adapter |
| `verified` | Curated built-in manifest or a local manifest explicitly marked `verified` |
| `community` | User/local manifest added to the local catalog |
| `local` | Local-only manifest explicitly marked `local` |

License/compatibility rules are enforced by `validateManifest`:

- Non-own adapters must be opt-in (`defaultEnabled: false`)
- GPL adapters are never default-enabled or bundled; distribution must remain `upstream-gpl-DO-NOT-BUNDLE`
- `external-npm` / `external-pypi` require `source.pkg`
- `remote-http` requires `source.url` or launch URL
- `env` entries must look like `ENV_VAR` or `ENV_VAR?`
- `minMarinaVersion` must be semver and compatible with the running Marina version
- `UNVERIFIED` licenses produce warnings and stay disabled by default

No upstream source code is stored in `adapters/` or `$MARINA_HOME/catalog/manifests/` — manifests are metadata only.

### Remote catalog (opt-in)

Marina can sync an explicit, read-only remote adapter catalog. Remote manifests are **never auto-loaded or auto-enabled**.

Configuration:

```json
{
  "catalog": {
    "remoteUrl": "https://catalog.example.test/manifests.json",
    "allowRemote": false,
    "remoteCacheTtlMs": 600000,
    "remoteSha256": "<64-hex sha256 of canonical {schema,manifests} payload>",
    "requireRemoteSignature": false,
    "sources": [
      { "url": "https://catalog.example.test/manifests.json", "name": "primary", "sha256": "<optional 64-hex pin>", "requireSignature": true },
      "https://mirror.example.test/manifests.json"
    ]
  }
}
```

Security rules:

- HTTPS is required except loopback HTTP hosts
- URLs with credentials or fragments are rejected
- Fetches do not follow redirects, enforce a 1 MB body cap and manifest-count cap, and validate every manifest with the Plugin SDK
- Results are cached under `$MARINA_HOME/catalog/cache` with an opaque filename and TTL; cached payloads (including envelope signatures and invalid entries) are re-validated on read
- Remote entries stay in cache until the user explicitly runs `marina catalog install-remote <id>`
- Installing only writes a normal local catalog manifest; the adapter still must be enabled in `marina.config.json`

Remote sync is opt-in: configure `catalog.remoteUrl`/`catalog.sources` and/or `catalog.packRemoteUrl`, then set `catalog.allowRemote: true` (or `MARINA_ALLOW_REMOTE_CATALOG=1` / `MARINA_ALLOW_REMOTE_PACKS=1`). The dashboard shows `remote disabled (opt-in)` and disables **Sync remote** until at least one side is both configured and allowed, and only calls the enabled side(s).

Envelope integrity:

- Payloads may carry top-level Ed25519 `signatures` over the canonical `{schema, manifests}` envelope. Signature statuses (`unsigned`/`untrusted`/`trusted`/`invalid`) are reported per source; invalid envelopes are rejected.
- Set `catalog.requireRemoteSignature`, `--require-signature`, a source `requireSignature`, or `MARINA_REQUIRE_REMOTE_SIGNATURE=1` to only accept trusted envelopes.
- Set `catalog.remoteSha256`, a source `sha256`, or `--sha256 <hex>` to pin the canonical content hash. Compute it with `catalogRemote.payloadContentHash(payload)` in code. Mismatches are rejected and never installed.
- Multiple sources (`catalog.sources` or `--sources url1,url2`) sync in order; duplicates resolve **first-source-wins**, later duplicates are reported invalid, and each entry carries `sourceUrl`/`sourceName`/`fetchedAt`/`contentHash`.

```bash
marina catalog sources [--url URL] [--sources URL,URL]
marina catalog sync --url https://catalog.example.test/manifests.json --allow-remote --sha256 <hex> --require-signature
marina catalog remote --allow-remote
marina catalog install-remote my-adapter --allow-remote --sha256 <hex>
marina catalog outdated --allow-remote [--refresh]   # compare local manifests vs cached remote index
marina catalog upgrade my-adapter --allow-remote [--refresh] [--dry-run] [--force]
```

Local-manifest lifecycle (`outdated`/`upgrade`) mirrors pack upgrades: statuses are `up-to-date`, `update-available` (newer version, or same version with changed manifest content), `installed-version-newer`, `version-unknown`, `not-in-catalog` and `catalog-entry-invalid`. `upgrade` only installs newer/changed remote manifests by default (silent downgrades refused unless `--force`), supports `--dry-run` and `--refresh`, and refuses built-in adapters (use `install-remote` only to shadow one intentionally). The dashboard shows a cache-only outdated badge via `GET /api/catalog/outdated` (never fetches).

### Publisher signing and trusted keys

All built-in **own** adapters are signed with the **Marina Team** release key (`src/marina-team-release.pem`, key id `ed25519:f9872706f8291f7790be8f3d0a967fc8`). That public key is a protected built-in trust anchor: it is always trusted (listed under trusted keys as `built-in`, cannot be removed, and is not copied into `$MARINA_HOME/catalog/trusted-keys.json`), so own adapters verify as `trusted (own)`. The release private key is not stored in this repository or by Marina. Verified third-party manifests remain `unsigned` unless their publisher signs them; publisher signatures protect community/local manifests, remote catalogs, remote pack catalogs, resource packs and profile bundles.

Manifests can carry Ed25519 publisher signatures:

```bash
# Generate a local publisher key pair (private key is never uploaded/stored by Marina)
marina ecosystem keygen --out ./publisher --name "Marina Team"

# Trust the public key in $MARINA_HOME/catalog/trusted-keys.json
marina ecosystem trust ./publisher.public.pem --name "Marina Team"

# Sign a manifest (produces a separate signed copy)
marina catalog sign ./manifest.json --key ./publisher.private.pem --out ./manifest.signed.json

# Verify signature status against the local trust store
marina catalog verify ./manifest.signed.json --json

# List/remove trusted keys
marina ecosystem keys [--json]
marina ecosystem untrust ed25519:...
```

Signature statuses:

- `unsigned` — no `signatures` field
- `untrusted` — signed, but the signing key is not in the local trust store
- `trusted` — valid Ed25519 signature from a trusted key
- `invalid` — malformed or tampered payload/signature; rejected by `catalog add`, `validateCatalog` and remote catalog validation

Behaviour:

- Trusted signed manifests added without an explicit tier automatically become `verified` local catalog entries.
- Signatures cover the manifest minus `signatures`/`signature` and local `catalog` metadata, so local install metadata does not break verification.
- Private keys are written only where the user requests (`--out`, mode `0600`) and are never stored in Marina state or bundles.
- Remote catalog entries with invalid signatures are rejected; trusted remote entries carry `trusted: true` and are installed as `verified` unless overridden.

### Skill and prompt packs (`marina.pack/v1`)

Marina can package and install portable **skills and prompts**:

```bash
# Build a pack from a source directory containing skills/<id>/SKILL.md and prompts/<id>.md
marina pack build ./my-pack.json --from-dir ./pack-src \
  --id my-pack --name "My Pack" --version 1.0.0 --author "Marina Team" \
  --sign-key ./publisher.private.pem

marina pack validate ./my-pack.json [--json]
marina pack install ./my-pack.json [--dry-run] [--force]
marina pack list [--json]
marina pack remove my-pack
```

Pack format:

- `schema: "marina.pack/v1"`
- metadata: `id`, `name`, `version`, `description`, `author`, `tags`, `marinaVersion`, `createdAt`
- `items`: `skill` items with safe relative `files` including `SKILL.md`, or `prompt` items with raw `content`/markdown or `template` + `arguments`
- `contentHash` verified on validate/install
- optional Ed25519 `signatures` using the same trusted-key store as manifests; invalid signatures are rejected
- installed atomically under `$MARINA_HOME/packs/<packId>/` with `installed.json` metadata
- installed skills are discovered by the skills adapter (`marina pack <id> skills` source) and installed prompts are loaded by the prompt loader; pack prompts with names matching the bundled prompt format become available as `marina_<name>` prompts after install
- installed packs can be inspected via `GET /api/packs`; `GET /api/packs/:id` returns metadata plus an integrity report, and the stored pack manifest at `$MARINA_HOME/packs/<id>/pack.json` enables verification/export/upgrade
- Integrity & lifecycle commands:
  ```bash
  marina pack inspect <id> [--json]            # verifies stored pack.json hash/signature + on-disk files for drift
  marina pack export <id> <out.json> [--force] # exports the stored pack.json (validated before writing)
  marina pack outdated [--allow-remote] [--refresh] [--json]
  marina pack upgrade <id> [--allow-remote] [--refresh] [--dry-run] [--force] [--json]
  ```
  `inspect` reports `missing`, `modified` and `unexpected` files (symlinks included) and fails if metadata/hash/signature/working files disagree. `outdated` compares installed versions with the remote pack index (semver ordering with prerelease support); `upgrade` installs a newer version only, refuses silent downgrades unless `--force`, and respects `--dry-run`/`--refresh`.

#### Remote pack catalog (opt-in)

Packs can also be discovered from a remote index (`marina.pack-catalog/v1`), mirroring adapter catalog security:

```json
{
  "catalog": {
    "packRemoteUrl": "https://packs.example.test/index.json",
    "allowRemote": false,
    "packRequireRemoteSignature": false,
    "packRemoteSha256": "<optional 64-hex canonical index pin>"
  }
}
```

Index format: `{ schema: "marina.pack-catalog/v1", packs: [{ id, name, version, author?, url, sha256?, tags? }], signatures? }`. Entry URLs may be relative to the index URL. Rules:

- HTTPS required (loopback HTTP allowed for tests); no redirects/credentials/fragments; 1 MB index cap, 8 MB pack cap, max 200 entries
- Optional Ed25519 envelope signatures over `{schema, packs}`; `packRequireRemoteSignature` / `--require-signature` requires a trusted envelope
- Entry `sha256` pins the pack `contentHash`; tampered packs are rejected by pack validation on install
- Cached under `$MARINA_HOME/packs/remote-cache` with TTL revalidation; cached listing via `GET /api/packs/remote` (cache only, never fetches)
- Remote packs are **never auto-installed**; use `marina pack install-remote <id>`

```bash
marina pack sync --allow-remote [--url URL] [--sha256 HEX] [--require-signature]
marina pack remote --allow-remote
marina pack install-remote starter-pack --allow-remote
```

## CLI commands

### Catalog

```bash
marina catalog list [query] [--type T] [--tier own|verified|community|local] [--license L] [--tag T] [--json]
marina catalog search <query> [--json]
marina catalog show <id> [--json]
marina catalog validate [manifest.json ...] [--json]
marina catalog add <manifest.json> [--tier community|verified] [--publisher NAME] [--force]
marina catalog remove <id>
marina catalog sources [--url URL] [--sources URL,URL] [--json]
marina catalog sync|remote [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--force] [--allow-remote] [--json]
marina catalog install-remote <id> [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--force]
marina catalog outdated [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--refresh] [--json]
marina catalog upgrade <id> [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--refresh] [--force] [--dry-run] [--json]
marina catalog sign <manifest.json> --key <private.pem> [--out FILE] [--force]
marina catalog verify <manifest.json> [--json]
marina ecosystem [summary] [--json]
marina ecosystem doctor [--config F] [--json]
marina ecosystem keygen [--out PREFIX] [--name N] [--force] | trust <public-key.pem> [--name N] | keys [--json] | untrust <keyId>
```

### Ecosystem doctor

`marina ecosystem doctor` (or `GET /api/ecosystem/health`, or **Run doctor** in the dashboard Ecosystem section) runs a read-only health report with six checks:

- **config** — config validation plus catalog/remote settings summary
- **catalog** — manifest validation, signature counts, local-manifest signature status (warns on untrusted local keys, errors on invalid manifests/issues)
- **packs** — verifies every installed pack against its stored `pack.json` and on-disk files (errors on missing/modified/unexpected drift; warns on untrusted pack signatures)
- **trusted-keys** — trusted publisher key count
- **remote-catalog** — configured/disabled state, cache sync state, envelope signature status, and outdated manifest count (never fetches)
- **remote-packs** — same for the remote pack catalog

Output: `{ ok, timestamp, summary: { status: 'ok'|'warn'|'error', checks, errors, warnings, failedChecks, warnChecks }, checks: [{ id, title, status, summary, details, errors, warnings }] }`. CLI exits `0` when there are no errors (warnings allowed) and `1` otherwise. The dashboard button shows the full report in a modal.

### Adapter authoring

```bash
# Validate one or more manifest files
marina adapter validate manifest.json

# Scaffold a metadata-only adapter package (manifest + README + test + package.json)
marina adapter new my-adapter \
  --type external-npm \
  --pkg @example/my-mcp-server \
  --version 1.0.0 \
  --license MIT \
  --env MY_TOKEN? \
  --out ./my-adapter
```

Supported manifest types: `own`, `external-npm`, `external-pypi`, `remote-http`.

### Portable profile bundles

```bash
# Export secret-free profile (adapters safe fields + policy/mode/context/tools/prompts/dashboard)
marina bundle export team-profile.json --name "Team Profile"

# Ed25519 publisher signing (same trust store as manifests/packs)
marina bundle export team-profile.json --name "Team Profile" --sign-key ./publisher.private.pem
marina bundle sign team-profile.json --key ./publisher.private.pem [--out FILE] [--publisher "Marina Team"]
marina bundle verify team-profile.json [--require-signature] [--json]

marina bundle inspect team-profile.json --json

# Preview changes (dry-run default), then apply; --require-signature demands a trusted publisher
marina bundle import team-profile.json
marina bundle import team-profile.json --require-signature
marina bundle import team-profile.json --apply
```

Bundle signatures use the same Ed25519 trust store (`$MARINA_HOME/catalog/trusted-keys.json`) and statuses (`unsigned`/`untrusted`/`trusted`/`invalid`) as adapter manifests and resource packs. Signatures cover the whole bundle (including `description`/`tags`, which the content hash does not), invalid signatures are rejected at validate/import time, and re-signing with the same key replaces that key's signature.

### Skill / prompt packs

```bash
marina pack build <out.json> --from-dir DIR --id I --name N [--version V] [--author "Marina Team"] [--sign-key KEY] [--force]
marina pack validate <pack.json> [--json]
marina pack install <pack.json> [--force] [--dry-run] [--json]
marina pack list [--json]
marina pack remove <id>
marina pack sign <pack.json> --key <private.pem> [--out FILE] [--force]
marina pack sync|remote [--url URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--force] [--json]
marina pack install-remote <id> [--url URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--force] [--dry-run]
marina pack inspect <id> [--json]
marina pack export <id> <out.json> [--force] [--json]
marina pack outdated [--allow-remote] [--refresh] [--json]
marina pack upgrade <id> [--allow-remote] [--refresh] [--force] [--dry-run] [--json]
```

Bundles:

- Never include `envVars`, headers, tokens, passwords or credential-like adapter fields
- Replace project paths with `${PROJECT_DIR}` on export and substitute back on import
- Carry `schema: "marina.bundle/v1"` and a `contentHash`; modified bundles are rejected
- Optionally carry Ed25519 `signatures` (Marina Team publisher by default) verified against the trusted-key store; `marina bundle verify|import --require-signature` requires a trusted signature
- Bundle target configs (`my.bundle` / `catalog.bundle`) are supported: export reads the top-level `bundle` target into `profile.catalog.bundle` (sanitized, `${PROJECT_DIR}` placeholders, no secrets), and import flattens `profile.catalog.bundle` into `catalog.bundle` while removing a legacy top-level `bundle` key
- Preserve existing local secrets in the target config when applying
- Create a `.bak` copy before writing config on apply

## Plugin SDK

```js
const { defineTool, defineAdapter, testAdapter } = require('./src/pluginSdk');

const echo = defineTool({
  name: 'echo_text',
  description: 'Echo text back',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  handler: async ({ text }) => ({ content: [{ type: 'text', text: String(text) }] }),
});

const adapter = defineAdapter({
  id: 'my-own',
  name: 'My Own Adapter',
  tools: [echo],
});

const report = testAdapter(adapter);
console.log(report.ok, report.errors);
```

Own adapters are registered in `src/own/index.js`, default-enabled in `src/config.js`, documented in `README.md`/`docs/ARCHITECTURE.md`, and added to the test suite. External adapters only need a validated manifest under `adapters/` (built-in catalog) or `$MARINA_HOME/catalog/manifests/` (local catalog).

## Contribution and release path

1. **External MCP server**: add `adapters/<id>.json` metadata manifest (or publish it for `marina catalog add`), keep `defaultEnabled: false`, document install command and GPL handling.
2. **Own clean-room adapter**: add `src/own/<id>.js`, register in `src/own/index.js`, default-enable in `src/config.js`, add focused tests, and update resource/prompt/tool counts.
3. **Preset / workflow / profile**: export a portable bundle with `marina bundle export`; share the JSON; consumers preview/import with `--apply`.
4. **Skills / prompts**: bundled skills/prompts live in `resources/skills/` and `resources/prompts/`; user resources follow the resources/prompts manager conventions.
5. **Release hygiene**: run `npm test`, `marina catalog validate`, `marina ecosystem --json`, `npm run scrutiny`, and update `CHANGELOG.md`/counts.

See also: [ARCHITECTURE.md](ARCHITECTURE.md), [COVERAGE.md](COVERAGE.md), [../adapters/README.md](../adapters/README.md), [../CONTRIBUTING.md](../CONTRIBUTING.md), [../SECURITY.md](../SECURITY.md).
