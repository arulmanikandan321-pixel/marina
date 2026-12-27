# Adapter manifests

One JSON file per adapter: **metadata only** — no third-party code lives in this folder.

Schema:

| Field | Meaning |
|---|---|
| `id` | adapter id used in `marina.config.json` |
| `name` | display name |
| `type` | `external-npm` \| `external-pypi` \| `remote-http` \| `own` |
| `source.pkg` / `source.url` / `source.repo` | upstream origin |
| `source.version` | pinned version where applicable |
| `source.license` | license of the **upstream** project (`UNVERIFIED` blocks default enable) |
| `launch.command` / `launch.args` | how Marina starts it (placeholders: `${PROJECT_DIR}`, `${env:NAME}`) |
| `env` | env var names the adapter reads (values come from secret files, process env, or per-adapter `envVars` persisted in config and masked in the UI/API/exports) |
| `risk` | `low` \| `medium` \| `high` (informational label shown in the dashboard; default confirmation gates come from curated lists in `src/presets.js`, not from `risk`) |
| `distribution` | `own` \| `upstream-mit` \| `upstream-apache` \| `upstream-bsd` \| `hosted-terms` \| `upstream-gpl-DO-NOT-BUNDLE` (`upstream-verify` remains a policy label for unverified future manifests) |
| `defaultEnabled` | only `own` are `true` currently (all external/remote stay `false`; user still installs upstream packages) |
| `notes` | handling rules / caveats |
| `homepage` (optional) | project/docs URL |
| `tags` (optional) | discovery tags used by the catalog search |
| `author` (optional) | manifest author/publisher |
| `minMarinaVersion` (optional) | minimum compatible Marina semver |
| `catalog` (optional) | local catalog metadata (`tier`, `addedAt`, `publisher`, `sourceUrl`) |
| `signatures` (optional) | Ed25519 publisher signatures (`{algorithm:'ed25519', keyId, value, signedAt}`) |

## Local catalog and validation

Community/enterprise manifests can be validated and added to `$MARINA_HOME/catalog/manifests`:

```bash
marina adapter validate manifest.json
marina catalog add manifest.json --tier community --publisher "Marina Team"
marina catalog list --tier community
marina catalog show <id>
marina catalog remove <id>
marina catalog sync --url https://catalog.example.test/manifests.json --allow-remote
marina catalog install-remote <id> --allow-remote
```

`marina adapter new <id> --type external-npm|external-pypi|remote-http|own --pkg P --out DIR` scaffolds a metadata-only manifest package. See [`../docs/ECOSYSTEM.md`](../docs/ECOSYSTEM.md).

**Rules** (see `../PERMISSIONS.md`): never copy upstream source into Marina; GPL adapters are never bundled; hosted endpoints are opt-in; unverified licenses stay disabled by default.
