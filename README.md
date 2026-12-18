# Gramps Web (Nimi Local-First Edition)

Local-first genealogical research workbench adapted from **[Gramps Web](https://www.grampsweb.org/)** (`gramps-project/gramps-web`) for the Nimi App platform (`managed-web` + `web`).

## Upstream Attribution & Baseline

- **Upstream repository:** https://github.com/gramps-project/gramps-web
- **Baseline commit:** `c6b0903` (*Break the lines of the relationship chart where they cross (#1809)*)
- **Original author & license:** David M. Straub and Gramps Web contributors — **AGPL-3.0-or-later** (see `LICENSE`)

## What This Adaptation Provides

- **Zero-login local-first workbench** — Launches offline immediately with the seeded 4-generation *Lindholm–Vargas Family Archive* persisted in `localStorage`.
- **Interactive SVG Family Trees** — Hourglass, Ancestor (Pedigree), and Descendant charts with zoom/pan, person inspector, quick parent/spouse/child linking, and BFS/LCA relationship calculator.
- **Full Gramps Record Domains** — People (`Ixxxx`), Families (`Fxxxx`), Timeline/Events (`Exxxx`), Hierarchical Places (`Pxxxx`), Primary Sources & Citations (`Sxxxx`), and Oral History Stories (`Nxxxx`).
- **GEDCOM 5.5.1 Import & Export** — Roundtrip `.ged` parser & serializer plus full JSON archive backup/restore.
- **On-Demand AI Family Historian (`historian` slot)** — Narrative Biography & Era Context generator and Oral History/Obituary structured record extractor via Nimi Runtime (`text.generate`, cloud or local).
- **Cross-App Integration (`gramps.genealogy.v1`)** — Passive read-only Nimi Integration provider exposing `list_people`, `get_person_family`, and `search_events`.

## Development Commands

```bash
pnpm install
pnpm run dev:web       # Vite dev server on http://127.0.0.1:4461
pnpm run test          # Vitest unit & lifecycle test suite
pnpm run build         # managed-web production bundle (dist/renderer)
pnpm run build:web     # web carrier bundle (dist-web)
pnpm run sync          # Refresh Nimi App Tools managed files
pnpm run check         # Validate manifest, AST boundaries, and bundles
pnpm run pack          # Package .nimiapp archive
```
