export type ReconciliationStatus = 'N'|'M'|'L'|'O';

// New Mac completions include the capture OS in the native library event namespace.
export function recentMacVersion(row: any): string | undefined {
  if (row?.native_device !== 'mac') return undefined;
  return /^native-library:macos(13|15)-[a-z0-9._-]+:[0-9]+$/i.exec(row.native_event_id ?? '')?.[1];
}

export function reconciliationPresentation(row: any): {status:ReconciliationStatus;badge:string;appleEvidence?:'native'|'ap'|'both'} {
  const status:ReconciliationStatus = ['N','M','L','O'].includes(row?.reconciliation_status)
    ? row.reconciliation_status
    : row?.source === 'lastfm' ? 'L' : 'N';
  // Status is the colour/state; the badge letter remains provenance.
  const sourceBadge = row?.native_device === 'mac' ? 'M'
    : row?.native_device === 'ios' ? 'P'
    : row?.source === 'lastfm' ? 'L' : 'N';
  const appleEvidence = String(row?.native_event_id||'').startsWith('apple-music:count:') ? 'ap' : (row?.native_device==='ios'||row?.native_device==='mac') ? row?.apple_music_event_id ? 'both' : String(row?.native_event_id||'').startsWith('apple-music:') ? 'ap' : 'native' : undefined;
  return {status,badge:appleEvidence==='ap'?'A':appleEvidence?sourceBadge:status === 'L' ? 'L' : sourceBadge,...(appleEvidence?{appleEvidence}:{})};
}
