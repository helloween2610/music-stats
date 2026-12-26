/** A reduced ranking weight is an explicit choice, not an upgrade candidate. */
export function canSuggestStarUpgrade(track:any):boolean {
  if(!track)return true;
  const weight=Number(track.rank_weight_override??track.rank_weight_custom??track.rankWeight??track.rank_weight??1);
  return !(Number.isFinite(weight)&&weight<1) && !track.no_rating && !track.noRating
    && !track.stop_rating_at && !track.stopRating && !/stop rating/i.test(String(track.comments||''));
}
