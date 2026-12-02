# Device pack catalog

Periphy ships its packs, but it can also discover and install packs from a remote catalog. This page
documents the format, the safety rules, and what pack authors need to do.

## Files

| File | Purpose |
|---|---|
| `devices/catalog.json` | Generated index of every bundled pack: ids, USB ids, driver, support, `tested` count, per-file SHA-256 and an aggregate content hash. |
| `schemas/pack-catalog.schema.json` | Schema for the catalog document. |
| `src/main/devices/catalog.ts` | Build, parse, fetch, install, update, uninstall, export/publish. |
| `scripts/catalog-packs.mjs` | Regenerates the catalog with the app's own hashing and validation code. |

## Regenerate and check

```bash
npm run catalog:packs            # rewrite devices/catalog.json
npm run catalog:packs -- --check # exit 1 if the committed catalog is stale (CI runs this)
```

The generator uses the same `buildPackCatalog`/`serializeCatalog` code as the app. If a pack's
`device.json` is rejected by the parser it is left out and reported as a warning.

## Remote catalogs

The Device library page accepts an HTTPS URL to a `catalog.json` (for example a GitHub raw URL or a
mirror). The bundled catalog stays available offline. Remote installs are treated as untrusted:

- HTTPS only, with size caps for the catalog, each file and the whole pack.
- Every downloaded file is checked against its SHA-256 and size before it is used.
- File paths are re-validated (`vendor/model`, no `..`, no absolute paths, allowlisted extensions).
- The pack is loaded and validated with `loadPacks` before it replaces anything. Protocol safety
  (vendor pages only, no firmware actions) still applies.
- The previous pack is moved to `.backups/` and restored if the new pack fails.
- Script packs need an explicit per-install confirmation and are only executable when the existing
  user-scripts setting is on.
- Uninstall only touches packs under the user data directory.

## Publishing from the app

The Device library can export an installed pack plus a PR description (device report, files, evidence
checklist). It never pushes to a remote; you review the folder and open the pull request yourself.

## Before you open a device PR

1. `npm run new-device -- --from-report <exported report folder>` (or write the pack by hand).
2. Fill the evidence table and mark every unconfirmed byte `"inferred": true`.
3. `npm run validate:devices -- --index` and `npm run catalog:packs`.
4. `npm test`, `npm run typecheck`, `npm run catalog:packs -- --check`.
5. Cite every source in `device.json` → `sources`; never use SignalRGB (see `docs/SOURCES.md`).
