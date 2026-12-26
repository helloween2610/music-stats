export type AcceptedNativeAuthorityRow={
  eventId?:unknown;
  exportAcknowledgedAt?:unknown;
  exportPending?:unknown;
  canonicalPlayCount?:unknown;
  canonicalObservationCount?:unknown;
};

export type AcceptedNativeMirrorAuthority={
  ready?:unknown;
  localCursor?:unknown;
  manifestCursor?:unknown;
};

const count=(value:unknown)=>{
  const numeric=Number(value);
  return Number.isSafeInteger(numeric)&&numeric>=0?numeric:NaN;
};

/**
 * Classify short-lived accepted-native presentation fallbacks that are safe
 * to forget after an older reconciliation delete.
 *
 * Absence from a paged Recent response is deliberately insufficient. The
 * caller must first synchronize the complete native mirror to the current
 * manifest, then provide an exact SQLite lookup for each event ID. Missing or
 * unacknowledged exports remain visible because they may still need upload.
 */
export function acceptedNativeFallbacksSafeToForget(
  rows:readonly AcceptedNativeAuthorityRow[],
  mirror:AcceptedNativeMirrorAuthority,
):string[]{
  const localCursor=count(mirror.localCursor);
  const manifestCursor=count(mirror.manifestCursor);
  if(mirror.ready!==true||!Number.isFinite(localCursor)||!Number.isFinite(manifestCursor)
    ||localCursor<manifestCursor)return [];

  const result=new Set<string>();
  for(const row of rows){
    const eventId=String(row?.eventId || '').trim();
    const acknowledgedAt=Number(row?.exportAcknowledgedAt);
    const plays=count(row?.canonicalPlayCount);
    const observations=count(row?.canonicalObservationCount);
    if(!eventId||!Number.isFinite(acknowledgedAt)||acknowledgedAt<=0||row?.exportPending===true)continue;
    if(plays!==0||observations!==0)continue;
    result.add(eventId);
  }
  return [...result].sort();
}
