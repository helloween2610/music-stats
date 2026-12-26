# Music Stats — Version 2 (primary)

## Current baseline — 2026-12-09

The user reconfirmed this application as **Version 2**. Current installed native builds are Mac 370 and iPhone 446. The recovery packages were originally created in `/Volumes/MIN LAB/Stats-Archives/2026-12-09-stable-370-446`. On 2026-12-09 the user confirmed copying them to their backup location and all four local .tar.gz packages were deleted. The old directory contains documentation/manifests/logs only. Obtain `source-version2-with-rules.tar.gz` from the user’s backup when restoring; its external location has not been provided.

Subsequent artist-grid and offline-row UI changes currently exist in source only; they have not been installed into those native builds or added to that stable archive. See `docs/SOURCE-RECOVERY.md` and `docs/RETIRED-PLATFORMS-2026-12-09.md` for current recovery and platform scope. Older Zalo deployment instructions below are historical and superseded; the active targets are Mac and iPhone, with the shared web preview/build retained.

Created 2026-10-02 from the current Version 1, before the old-system visual redesign.

- Version 1 remains untouched at `/Volumes/MIN LAB/Pepple app/music-stats`.
- Version 1 preview: http://127.0.0.1:4173/browser.html
- Version 2 workspace: `/Volumes/MIN LAB/Pepple app/music-stats-v2`.
- Version 2 preview: http://127.0.0.1:4174/browser.html
- Start Version 2: run `npm run dev:web` from `zalo-miniapp/music-stats` inside this directory.
- `v1-baseline.sha256.json` records the copied Version 1 file hashes before Version 2 configuration changes.

## Development scope

For Zalo Mini App extension deployments, open `Music Stats V2.code-workspace` in VS Code. Its only workspace folder is the V2 frontend (`zalo-miniapp/music-stats`), with a visible V2 window title. The extension builds the open project: opening the archived `music-stats/zalo-miniapp/music-stats` folder will still deploy V1. The latest observed V1 deployment output used `index.D4B38pzs.module.js` and `index-CwT9Cisg.css`.

On 2026-10-02 the user designated Version 2 as the primary application. All subsequent development, builds and deployments use this workspace. The frontend uses the existing production API; backend deployments also use the V2 server source and existing production service. Version 1 remains a source backup. Run `npm run deploy` from this root for the Zalo frontend, or `npm run deploy:server` for the backend when requested.

## Redesign from old-system screenshots

- Dark background, gold navigation, round artist portraits, prominent square album covers, compact song rows.
- Audit and add real artist, album, and song metadata: play counts, listening time, release date/year, date added, update date, song duration and listened/total track counts.
- User confirmed `+` means date added/age in library; the bookmark-like icon means **update date**, not last played; `10/10` means listened tracks / total tracks.
- Color rules supplied and implemented: library age, artist total listening days, release year, Apple stars, and duration. Saturated duration colors require strictly more than 2 total listening hours.
- Preserve all existing filtering, library membership, period ranking, history and parent-page Back behavior.

## Implemented and verified

Dark/gold theme, round artist galleries, larger album covers, song artwork and metadata, release-year/added/update/duration/rating colors. Genre rows now include song count and listening time. Rank/history/filter logic retained.

Metadata uses the read-only existing `/library/tracks` and `/ratings` APIs. Date Modified and album catalog track counts are supplied from the Apple Music export via `zalo-miniapp/music-stats/scripts/import-export-metadata.py`; run this importer again after updating the export. Artist/album update date is the latest Date Modified among their known songs. The primary export is now Library.xml; exact release dates are displayed in song details when present. Supplemental metadata also retains Persistent ID, favorites, dislikes, album rating, composer and BPM.

Validation: TypeScript, 34 automated tests, web and Zalo builds passed. Live metadata API + server-rendered song/artist component smoke test passed. No backend deployment performed.

### Preview refinements — 2026-10-02
- Weekly stacked comparison starts with no weekday selected; tapping the selected day clears it.
- Artist and album galleries use three columns.
- Artist counts display library/listened as `49/42♪`; last-played dates use an outline play icon with accessible descriptions. Added dates stay hidden in overview tiles, and appear beside listening metrics in the All time artist list.
- Album metadata precedes listening metrics; song album/year/added date share a line.
- Overview genre labels display uppercase.
- Validation: TypeScript, all 34 tests, and web production build pass.

### Library.xml and compact filters — 2026-10-02
- Primary source: `~/Library/Mobile Documents/com~apple~CloudDocs/05 MUSIC iC/Library.xml`.
- The installed Mac sync agent uses `library_file` in its private config. It still polls every three minutes and imports only when requested from the app.
- Exclude `Playlist Only = true` from library membership; preserve server tracks and all listening history. 3,147 main-library entries become 3,075 canonical songs after merging duplicates.
- Match saved Persistent IDs first, with the established matching fallbacks for the first XML import. Keep existing date-added values and pre-December-2024 listening baselines.
- XML dates are converted from UTC to Vietnam time; release dates remain calendar dates. Extra metadata is saved locally and refreshed in the preview during sync when the V2 volume is mounted.
- Backup before the first XML import is under `~/Library/Application Support/music-stats/backups/before-library-xml-20261002-231953`.
- Compact period filters fit one row. Artist period lists support rising/new-entry filters with exact differences against the previous period (hours, or plays when that sort is selected).
- Rank-change badges use a single line; the duplicate caret indicator is removed. Artist track counts sit closer to listening metrics.
