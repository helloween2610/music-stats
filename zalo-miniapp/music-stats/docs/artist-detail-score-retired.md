# Artist detail score retired — 2026-12-07

User requested removal of the artist detail Điểm card and its dedicated calculation, with reconstruction notes retained. This applies to Mac and iPhone. Keep ordinary artist ranks, hours, songs, library albums and charts. Other score consumers (Top Artist point sorting and overview score board) remain supported.

Removed paths: ArtistScreen score card; artist detail VM fields hasPts/pts/ptsRank/parts; artist detail preference score; artistDetail server call to artistPointsMemo; localArtistDetail native call to localArtistPoints. No historical data or settings rows are deleted. Old cached detail responses can contain points but no UI consumes them. Old interface preferences are normalized against the remaining section IDs.

## Reconstruction

Use existing server/src/points.ts artistPoints (memoized by artists.ts artistPointsMemo) and ios/App/App/CloudPlayStore.swift localArtistPoints. Return the selected artist row as detail.points. VM formats points with d1, rank as #N, and parts with ptRows. Sample uses S.PTS and partRows. Restore the score detail preference and the JSX below only after explicit request; do not accidentally re-enable this work while modifying artist charts.

Eight components in order: Đánh giá bài, Hạng All time, Hạng từ 04/2024, Thành tích tuần, Thành tích tháng, Thành tích năm, Album top 30, Bài top 100. Total is their sum; ties use all-time rank component. Scored artist set comes from r_all_artists. Full current formula reference follows (archived from server/src/points.ts):

```text
// Artist points "Điểm" (Lark "R ALL Artist data": R ALL (pt), R ALL). Every relative part compares
// the artist only with the other artists in the scored set (settings "r_all_artists", Lark's
// hand-picked list).
//   RA AT        rated tracks / tracks + rating sum / rated tracks + rated tracks / 5
//                (rated = rating > 0 and not "Stop rating"; the sum includes every rating)
//   R AT         artists in the set ranked lower all-time (by hours) / 3
//   R AT T04/24  artists in the set ranked lower since 04/2024 / 2; an artist with no rank there
//                (every logged play excluded) scores 0
//   PT WW/MM/YY  artists in the set with fewer (but some) week / month / year points, counting only
//                artists that have an R AT T04/24 rank (Lark counts that column)
//     week points  = weeks at artist top 1 + Σ songs' weeks at top 1 / 3 + Σ albums' weeks at top 1 / 2
//     month points = artist top 1/2/3 × 3/2/1 + months with 50+ plays + (songs × 3/2/1) / 3 + (albums × 3/2/1) / 2
//     year points  = artist top 1/2/3 × 5/3/1 + (songs × 5/3/1) / 3 + (albums × 5/3/1) / 2
//   R Album      albums in the all-time album top 30
//   R Song       songs in the all-time song top 100 (MONO: songs over 6 h with no excluded logged play)
//   R ALL (pt)   sum of the above; R ALL = rank by points, ties broken by R AT
```

## Former card

```tsx
      {a.hasPts && (
        <div className="card" style={{ ...detailStyle('score'), marginTop: 20, padding: 14 }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
            <div className="lbl">Điểm</div>
            <div className="sub13">hạng điểm {a.ptsRank}</div>
          </div>
          <div className="num" style={{ fontSize: 36, fontWeight: 700, letterSpacing: -0.5, lineHeight: 1, marginTop: 6 }}>{a.pts}</div>
          <div style={{ marginTop: 12 }}><PartRows parts={a.parts} /></div>
        </div>
      )}
```
