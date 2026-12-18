# Gramps Web — Local-First Genealogy Workbench

Gramps Web is a local-first family history and genealogical research workbench modeled on the open-source Gramps genealogy system. Explore interactive multi-generation ancestor, descendant, and hourglass family tree charts, manage people, families, events, hierarchical places, primary sources, and oral history stories, and import or export standard GEDCOM 5.5.1 files directly in your browser.

## First Steps

1. **Explore the interactive Family Tree immediately** — Gramps Web opens offline with a seeded four-generation starter archive (the Lindholm–Vargas Family Archive, 1868–2016) so you can inspect charts, relationships, timelines, places, and citations right away without creating an account or signing in.
2. **Switch chart modes & focus ancestors** — In **Family Tree**, toggle between **Hourglass**, **Ancestors**, and **Descendants**, pan or zoom the SVG tree, click any person card to inspect their vital dates, relationships, events, sources, and oral history notes, or click **Focus in Tree** to recenter the pedigree on that ancestor.
3. **Add & link relatives** — Use **Add Person** from the top bar or quick **+ Parent / + Spouse / + Child** actions in the Person Inspector to grow your tree, and switch across **People**, **Families**, **Timeline**, **Places**, **Sources**, and **Stories** to maintain structured Gramps records (`Ixxxx`, `Fxxxx`, `Exxxx`, `Pxxxx`, `Sxxxx`, `Nxxxx`).
4. **Import or export GEDCOM 5.5.1** — Open **GEDCOM & Archive** from the header to import an existing `.ged` file (merge into the current archive or replace it), download your family tree as a standards-compliant UTF-8 GEDCOM 5.5.1 file compatible with Gramps Desktop and major genealogy tools, or save/restore a complete JSON archive snapshot.

## Optional AI Family Historian (Nimi Runtime)

Open **AI Historian** from the header or from any person's inspector whenever you want on-demand AI assistance routed through your connected Nimi Runtime using the optional `historian` text-generation slot (cloud or local model):

- **Narrative Biography & Era Context** — Generates a grounded biographical narrative, historical era timeline, and research leads for any selected person based on their recorded dates, places, occupations, events, and citations, with one-click saving as an Oral History note attached to that person.
- **Oral History & Obituary Extractor** — Paste a paragraph of a family member's oral history or an obituary (or click **Load Sample Story**) to extract structured Person, Birth, Marriage, Death, Place, and Family records as JSON, review the draft, and add the extracted records to your tree in one click.

AI Historian is entirely optional. If Nimi is disconnected or the `historian` slot is not yet configured, clicking an AI action opens Nimi Center to guide setup while leaving your local family tree, unsaved edits, and story drafts untouched. Always verify AI-generated narratives and extracted facts against primary archival records.

## Cross-App Genealogy Integration

When connected to Nimi Runtime, Gramps Web passively registers the local partner service `gramps.genealogy.v1` (**Gramps Web · Family Tree & Genealogy**) with read-only operations (`list_people`, `get_person_family`, and `search_events`). Permitted Nimi Apps can look up relatives, family branches, and chronological events under Nimi Home permissions; Gramps Web unregisters automatically on disconnect or session revocation.

## Data & Privacy

- All people, families, events, hierarchical places, sources, citations, and oral history stories are stored locally in your browser's `localStorage` on this device (`gramps-web.nimi.archive.v1`).
- No genealogy server, remote database, or third-party account is required, and no telemetry or background analytics are sent.
- Export a GEDCOM 5.5.1 (`.ged`) file or full JSON backup at any time from **GEDCOM & Archive**.
- Only the selected person summary or oral history paragraph you explicitly submit inside **AI Historian** is sent to your configured Nimi Runtime model.

## Limitations

- This local-first Nimi App runs entirely in the browser without a Gramps Web API Python backend, multi-user permissions, real-time server sync, DNA chromosome matching, or self-hosted tile map servers.
- Very large family trees (tens of thousands of individuals) and binary media attachments are constrained by browser `localStorage` capacity; for huge multi-gigabyte archival databases, export GEDCOM 5.5.1 to Gramps Desktop.
- Exported GEDCOM files and saved notes do not embed machine-readable AI provenance tags automatically; AI-authored stories are labeled inside the app as `AI Historian` notes.

## Help & Upstream Project

- Gramps Web Nimi adaptation & issue tracker: https://github.com/nimiplatform/gramps-web/issues
- Upstream Gramps Web project (AGPL-3.0-or-later): https://github.com/gramps-project/gramps-web
- Official Gramps Web documentation: https://www.grampsweb.org/
- Gramps Desktop project: https://gramps-project.org/
