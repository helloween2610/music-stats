# Detail screen contract — 2026-12-07

## Mac
- Album, artist library and playlist songs occupy one left column; song body scrolls independently with a fixed heading. Artist Apple Music catalog remains unchanged.
- Right column spans two grid columns. Album tiles precede chart. Four album tiles per row; related playlists use three columns. Aligned headings and first cover tops. No album-cover shadow.
- Rectangular charts are 1.3225 times the original height (two successive 15% requests); square clocks excluded.
- Other albums title: Albums khác của [artist]. Artist library title: N album / N albums.

## Related playlists, both platforms
- Only playlists with at least 5 songs are eligible, including random fillers, in playlist, album and artist sections.
- Rank shared distinct song IDs first, shared artists second; random fill after related matches.
- Related matches do not require custom artwork. Random fillers require custom/generated cover.
- Exclude self, duplicates, hidden playlists, names starting M_, N_, A_ (case insensitive, trimmed), and exact Test (case insensitive, trimmed).
- Mac: three columns and at most 6 (3 × 2), updated 2026-12-07. iPhone/non-Mac: three columns and at most 9. If eligible pool is smaller, show only available playlists.
- Stable random filler priority during a running session; playback rerenders must not reshuffle tiles.
- iPhone related playlist titles occupy one line with ellipsis, like Home Loved playlists.
- Use the Home Loved playlist tile presentation. Unranked items must remain visible without fabricated score/rank.

## Retired artist score
See artist-detail-score-retired.md. Remove the detail card and its dedicated native/server point-computation call; keep other explicit ranking/overview score consumers. No data deletion.

## Release
Final packages mac339-detail-layout and ios407-detail-layout include these changes. Earlier intermediate 337/338 and 405/406 are superseded. Mac packaging must replace the complete app bundle; ditto overlay can leave stale signed resource files.

## Mac entity playlist sections (preview update)
Album/artist library detail: related playlists below album tiles, above chart; maximum 8 in four columns/two rows. Seed with matching artist tracks, additionally matching album title for album detail. Use the same related/filler eligibility rules. No new iPhone or Apple Music catalog section.

## Mac album strips and chart headings
Artist library/other albums: single horizontal row, four visible tiles, overflow scroll instead of wrapping. Mac album and artist monthly charts: Giờ nghe và lịch sử hạng heading.

## Mobile album/artist related sections — 2026-12-07

After collection information, mobile library details render albums → related playlists → monthly history, matching the Mac section order. Related playlists reuse the shared eligibility/ranking/filler rules, display up to 9 tiles in 3 columns, and truncate names to one line. Mac retains 8 entity-related tiles in 4 columns. Both platforms show the history heading. Artist Apple Music catalog layout is unchanged. Verified preview at 510px and Mac: both mobile entities have 9 tiles/3 columns and correct DOM/visual order; Mac album has 8 tiles/4 columns. Typecheck and production web build pass. Preview only; no native install.

## Mobile footer and album strip — iPhone409

Mobile playlist/album information is ordered last; artist library information follows its history chart. Album strips occupy the full screen width, show three columns on one horizontal row, and overflow horizontally. Standard album thumbnails and Best Albums covers have no box-shadow; shelf decoration and unrelated controls retain their shadows. Preview verified all five Aephanemer albums on one row, x=0, width537 and scrollWidth895; all cover shadows none. Signed iPhone409 installed/launched with unchanged database table hashes.
