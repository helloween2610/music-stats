import {useEffect,useSyncExternalStore} from 'react';
import {loadFormation,readFormation,subscribeFormation,type FormationArtist} from '@/lib/artist-formation';
import {releaseTone} from '@/lib/metadata';
import {readAppearancePreferences,subscribeAppearancePreferences} from '@/lib/appearance-preferences';
export function ArtistFormationYear({artist,empty=''}:{artist:FormationArtist;empty?:string}){
  useSyncExternalStore(subscribeAppearancePreferences,readAppearancePreferences,readAppearancePreferences);
  const formation=useSyncExternalStore(subscribeFormation,()=>readFormation(artist),()=>null);
  const evidence=JSON.stringify(artist);
  useEffect(()=>{void loadFormation(artist);},[evidence]);
  if(!formation)return empty?<>{empty}</>:null;
  return <span data-meta-key="year" className={`tone-${releaseTone(formation.year)}`} title={`Năm thành lập · MusicBrainz: ${formation.sourceUrl}`} aria-label={`Năm thành lập: ${formation.year}`}>{formation.year}</span>;
}
