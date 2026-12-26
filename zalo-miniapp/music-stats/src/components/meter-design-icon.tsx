import {type MeterDesign} from '@/lib/meter-design';
export function MeterDesignIcon({design}:{design:MeterDesign}) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" data-meter-design={design}>
    {design==='original'?<path d="M6 18V10 M12 18V5 M18 18V8"/>:
      design==='stereo-wave'?<><path d="M3 9C6 3 9 15 12 9S18 3 21 9"/><path d="M3 16C6 10 9 22 12 16S18 10 21 16"/></>:
      design==='classic-device'?<><rect x="4" y="6" width="16" height="12" rx="2"/><path d="M12 15l4-6"/></>:
      <path d="M4 18a9 9 0 1 1 16 0 M12 16l4-7"/>}
  </svg>;
}

