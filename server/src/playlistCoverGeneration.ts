type CoverTrack={title:string;artist:string;album:string;year:string;genre:string};
export type PlaylistCoverInput={playlistName:string;trackCount:number;artists:string[];albums:string[];tracks:CoverTrack[]};

type CoverEnv={
  DB:D1Database;
  OPENROUTER_API_KEY?:string;
  OPENROUTER_PROMPT_MODEL?:string;
  OPENROUTER_IMAGE_MODEL?:string;
};

const PROMPT_MODEL='openai/gpt-5.2';
const IMAGE_MODEL='openai/gpt-image-2.6-flare';
const fold=(value:unknown)=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const clean=(value:unknown,max=200)=>String(value||'').normalize('NFC').trim().replace(/\s+/g,' ').slice(0,max);
const cleanList=(value:unknown,max:number)=>Array.isArray(value)?value.map(item=>clean(item)).filter(Boolean).slice(0,max):[];
const antiRepeatDirection='Musical fit takes priority over novelty. Keep an emotionally coherent scene with clear visual hierarchy and depth. Let the musical evidence determine the rendering treatment, texture, edge clarity and lighting; do not default to either painterly softness or crisp polished detail. Both are valid when appropriate. Haze, brushwork and diffuse light are optional, as are clear air, sharply resolved detail and luminous fantasy lighting. Choose the subject and framing from the supplied collection evidence and its stated balance, not from a preset composition family. Choose freely among environments, architecture, natural phenomena, objects and human subjects based on the music; give human subjects no preference. A scene without people is a complete composition, not a fallback. Include a person only when their presence meaningfully serves this specific concept; do not routinely add a figure for scale, emotion or a focal point. If human figures are chosen, use one person or at most two as a couple, never identifiable musicians, groups, crowds or additional background figures. Avoid repeating an entire recent scene or its exact combination of subject, framing and motifs; vary only what still serves this music. Do not force abstract geometry, crystals or machinery merely to look different.';

function subjectDirection(input:PlaylistCoverInput,subject:'album'|'playlist'|'artist'|'genre') {
  if(subject==='genre')return 'Design a clean, minimalist editorial music-genre tile cover in the exact house style of modern Apple Music / Spotify curated genre cards. Choose ONE focused visual backdrop that captures the genre’s sonic mood: either dramatic atmospheric landscape photography, a stark minimalist object or architectural study, duotone/monochrome fine-art photography, or a rich luminous fluid abstract color gradient. Keep the composition uncluttered with generous negative space and strong contrast so typography reads effortlessly at small thumbnail size. Never create busy fantasy collages, cluttered scenes, characters with weapons, badges, frames, borders, or UI chrome.';
  if(subject==='artist')return antiRepeatDirection+' This is a symbolic artist avatar, not an album sleeve or a photograph of the real artist. Express the musical identity through original imagery; do not invent a likeness of real band members. Keep the focal subject readable in a small circular crop, with safe margins. No text or logos.';
  if(subject!=='playlist'||!/plt|spl/i.test(input.playlistName))return antiRepeatDirection;
  return antiRepeatDirection.replace('give human subjects no preference. A scene without people is a complete composition, not a fallback. Include a person only when their presence meaningfully serves this specific concept; do not routinely add a figure for scale, emotion or a focal point.', 'prefer a human protagonist for this Plt/SPl collection, integrated meaningfully with its musical identity and setting; this is a preference, not a requirement.');
}

function playlistThemeDirection(input:PlaylistCoverInput){
  return `Give equal weight (50/50 creative guidance) to the meaning of the playlist name “${input.playlistName}” and the musical identity of its artists, albums and tracks. Ignore numeric sorting prefixes when interpreting the name. Let both sources jointly shape the main subject, setting, emotional energy and visual style; neither should dominate or reduce the other to background decoration. Synthesize one coherent scene rather than splitting the image into two halves. Interpret the name naturally or metaphorically when that better fits the music, without forcing a literal illustration. Express rhythm and emotion through whichever visual elements best fit the evidence, without assuming a human protagonist. Choose a coherent visual treatment appropriate to this collection, without privileging a particular rendering style. Recent-cover references are avoidance evidence only, never a source of subjects to copy.`;
}

export function cleanPlaylistCoverInput(value:unknown):PlaylistCoverInput|null{
  const body=value&&typeof value==='object'?value as Record<string,unknown>:null;
  const playlistName=clean(body?.playlistName,300);
  if(!body||!playlistName)return null;
  const tracks=Array.isArray(body.tracks)?body.tracks.slice(0,30).flatMap(item=>{
    if(!item||typeof item!=='object')return [];
    const row=item as Record<string,unknown>,title=clean(row.title),artist=clean(row.artist),album=clean(row.album);
    if(!title&&!artist&&!album)return [];
    return [{title,artist,album,year:clean(row.year,20),genre:clean(row.genre,100)}];
  }):[];
  return {playlistName,trackCount:Math.max(0,Math.min(100000,Math.round(Number(body.trackCount)||tracks.length))),
    artists:cleanList(body.artists,12),albums:cleanList(body.albums,12),tracks};
}

export function playlistCoverFallbackPrompt(input:PlaylistCoverInput,subject:'album'|'playlist'|'artist'|'genre'='playlist'){
  const artists=input.artists.slice(0,8).join(', ')||'the playlist membership';
  const albums=input.albums.slice(0,6).join(', ');
  if(subject==='genre'){
    return `Square, full-bleed minimalist editorial music genre cover for “${input.playlistName}”, inspired by the sonic atmosphere of ${artists}. ${subjectDirection(input,'genre')} ${genreCoverTypography(input)}`;
  }
  return `Square, full-bleed, text-free original album artwork for “${input.playlistName}”. ${subject==='playlist'?playlistThemeDirection(input):''} Build one emotionally coherent visual world informed by ${artists}${albums?` and the albums ${albums}`:''}, without depicting musicians or copying any existing album cover. Infer the scene's emotional energy, brightness, weather, lighting and color palette from that musical evidence: it may be radiant, vivid, warm, airy, restrained, nocturnal or dark, whichever genuinely fits; never default to darkness. Create clear focal hierarchy and depth with lighting and material treatment suited to the concept. ${subjectDirection(input,subject)} Sophisticated music artwork, coherent detail and composition, no collage. No text, letters, numbers, logos, badges, borders, UI, watermarks or recognizable copyrighted cover composition.`;
}

async function openRouterJson(key:string,path:string,body:unknown,timeoutMs:number){
  const response=await fetch('https://openrouter.ai/api/v1/'+path,{method:'POST',headers:{Authorization:`Bearer ${key}`,'content-type':'application/json','HTTP-Referer':'https://stats.helloween2610.workers.dev','X-Title':'Sổ Nghe Nhạc playlist covers'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeoutMs)});
  const data=await response.json().catch(()=>null) as any;
  if(!response.ok){
    const message=clean(data?.error?.message||data?.message||`OpenRouter HTTP ${response.status}`,500);
    const error=new Error(message) as Error&{status?:number};error.status=response.status;throw error;
  }
  return data;
}

export function albumCoverTypography(input:PlaylistCoverInput){
  return `Include the artist identity "${input.artists[0] || ''}" and the exact album title "${input.playlistName}" in the artwork. Prefer the artist's authentic recognizable logo if confidently known; otherwise typeset the exact artist name clearly, without inventing a logo. Render the album title legibly with its original spelling and diacritics. Integrate both into a balanced cover composition with safe margins, without obscuring the focal artwork. No other text, badges, UI or watermarks.`;
}

export function genreCoverTypography(input:PlaylistCoverInput){
  return `Typeset the exact genre title "${input.playlistName}" prominently and legibly across 1 to 3 clean stacked lines in crisp, high-contrast modern geometric sans-serif or refined editorial serif typography (clean flat white, off-white, or bold accent lettering with NO heavy drop shadows, NO 3D bevels, NO metallic chrome effects). Place the title cleanly with generous margins (top-left, centered, or lower-center) so it remains immediately readable at thumbnail size. Do not include any artist names, track titles, extra subtitles, badges, logos, borders, or watermarks.`;
}

function coverFallbackPrompt(input:PlaylistCoverInput,subject:'album'|'playlist'|'artist'|'genre'){
  const prompt=playlistCoverFallbackPrompt(input,subject);
  if(subject==='genre')return prompt;
  return subject==='album'
    ? prompt.replace('text-free original','original').replace('No text, letters, numbers, logos, badges, borders, UI, watermarks or recognizable copyrighted cover composition.',albumCoverTypography(input))
    : prompt;
}

async function recentCoverPrompts(env:CoverEnv,input:PlaylistCoverInput){
  try{
    const rows=await env.DB.prepare(`SELECT prompt FROM playlist_custom_covers
      WHERE playlist_key<>?1 ORDER BY updated_at DESC LIMIT 8`).bind(fold(input.playlistName).slice(0,300)).all<{prompt:string}>();
    return (rows.results||[]).map(row=>clean(row.prompt,360)).filter(Boolean);
  }catch{return [] as string[];}
}

async function composePrompt(env:CoverEnv,input:PlaylistCoverInput,subject:'album'|'playlist'|'artist'|'genre'){
  const model=env.OPENROUTER_PROMPT_MODEL||PROMPT_MODEL;
  const membership=JSON.stringify(input,null,2);
  const recent=await recentCoverPrompts(env,input);
  const recentDirection=recent.length
    ? `Recent covers used these directions; avoid copying their complete scene, but retain fitting subjects and choose the rendering treatment independently:\n- ${recent.join('\n- ')}`
    : 'No recent-cover prompt history is available; choose a scene that fits the music.';
  const finalDirection=subjectDirection(input,subject)+(subject==='playlist'?' '+playlistThemeDirection(input):'');
  const typographyRule=subject==='album'?albumCoverTypography(input):subject==='genre'?genreCoverTypography(input):'Do not include text, letters, numbers or logos.';
  try{
    const data=await openRouterJson(env.OPENROUTER_API_KEY!,'chat/completions',{model,temperature:.85,max_tokens:500,messages:[
      {role:'system',content:'You are the art director for a private music statistics app. Return only one final English image prompt, 90–150 words. Infer a visual world from the supplied release or collection, artist and track list. The music evidence must determine the emotional energy, brightness, weather, lighting and palette: freely choose radiant, vivid, warm, airy, restrained, nocturnal or dark treatment as appropriate, and never default every playlist to darkness. Keep these presentation requirements constant: square full-bleed original artwork; clear focal hierarchy and depth; coherent composition. Never make a collage, depict identifiable musicians, copy an album cover, or include badges, frames, UI, or watermarks. '+typographyRule},
      {role:'user',content:`Create the cover prompt for this ${subject} from its musical evidence.\n${finalDirection}\n${recentDirection}\nEvidence:\n${membership}`},
    ]},60000);
    const prompt=clean(data?.choices?.[0]?.message?.content,3000);
    const directed=prompt?`${prompt} ${finalDirection}`:'';
    return {prompt:directed?(subject==='album'||subject==='genre'?directed+' '+typographyRule:directed):coverFallbackPrompt(input,subject),model};
  }catch{return {prompt:coverFallbackPrompt(input,subject),model:'local-house-style-fallback'};}
}

export async function generatePlaylistCover(env:CoverEnv,value:unknown,subject:'album'|'playlist'|'artist'|'genre'='playlist'){
  if(!env.OPENROUTER_API_KEY)return {ok:false as const,status:503,error:'openrouter_not_configured'};
  const input=cleanPlaylistCoverInput(value);
  if(!input)return {ok:false as const,status:400,error:'invalid_playlist_cover_input'};
  const composed=await composePrompt(env,input,subject),imageModel=env.OPENROUTER_IMAGE_MODEL||IMAGE_MODEL;
  try{
    const data=await openRouterJson(env.OPENROUTER_API_KEY,'images',{
      model:imageModel,prompt:composed.prompt,aspect_ratio:'1:1',n:1,output_format:'jpeg',output_compression:82,quality:'high',
    },180000);
    const image=data?.data?.[0],base64=String(image?.b64_json||'').trim(),mime=clean(image?.media_type,100)||'image/png';
    if(!base64||!/^image\/(png|jpeg|webp)$/i.test(mime))return {ok:false as const,status:502,error:'openrouter_image_missing'};
    return {ok:true as const,image:`data:${mime};base64,${base64}`,prompt:composed.prompt,promptModel:composed.model,imageModel,costUsd:Number(data?.usage?.cost)||undefined};
  }catch(error){
    const status=Number((error as any)?.status)||502;
    return {ok:false as const,status:status===402?402:502,error:status===402?'openrouter_credit_required':'openrouter_image_failed',message:clean((error as Error)?.message,500)};
  }
}

function parsedImage(value:unknown){
  const match=String(value||'').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if(!match||match[2].length>2_000_000)return null;
  try{const bytes=Uint8Array.from(atob(match[2]),char=>char.charCodeAt(0));return bytes.length<=1_500_000?{mime:match[1].toLowerCase(),base64:match[2],bytes}:null;}catch{return null;}
}

export async function savePlaylistCover(env:CoverEnv,value:unknown){
  const body=value&&typeof value==='object'?value as Record<string,unknown>:null;
  const name=clean(body?.playlistName,300),key=fold(name).slice(0,300),image=parsedImage(body?.image);
  const prompt=clean(body?.prompt,3000),promptModel=clean(body?.promptModel,200),imageModel=clean(body?.imageModel,200);
  if(!body||!name||!key||!image||!prompt||!imageModel)return {ok:false as const,error:'invalid_playlist_cover'};
  const updatedAt=new Date().toISOString();
  await env.DB.prepare(`INSERT INTO playlist_custom_covers
    (playlist_key,playlist_name,image_base64,mime_type,prompt,prompt_model,image_model,cost_usd,updated_at)
    VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(playlist_key) DO UPDATE SET
    playlist_name=excluded.playlist_name,image_base64=excluded.image_base64,mime_type=excluded.mime_type,
    prompt=excluded.prompt,prompt_model=excluded.prompt_model,image_model=excluded.image_model,cost_usd=excluded.cost_usd,updated_at=excluded.updated_at`)
    .bind(key,name,image.base64,image.mime,prompt,promptModel||'unknown',imageModel,Number(body.costUsd)||null,updatedAt).run();
  return {ok:true as const,key,updatedAt};
}

export async function generateAndSavePlaylistCover(env:CoverEnv,value:unknown){
  const input=cleanPlaylistCoverInput(value);
  if(!input)return {ok:false as const,status:400,error:'invalid_playlist_cover_input'};
  const generated=await generatePlaylistCover(env,input);
  if(!generated.ok)return generated;
  const saved=await savePlaylistCover(env,{playlistName:input.playlistName,image:generated.image,prompt:generated.prompt,
    promptModel:generated.promptModel,imageModel:generated.imageModel,costUsd:generated.costUsd});
  if(!saved.ok)return {ok:false as const,status:502,error:'playlist_cover_save_failed'};
  return {ok:true as const,key:saved.key,updatedAt:saved.updatedAt,prompt:generated.prompt,
    promptModel:generated.promptModel,imageModel:generated.imageModel,costUsd:generated.costUsd};
}

export async function listPlaylistCovers(env:CoverEnv){
  const rows=await env.DB.prepare(`SELECT playlist_key key,playlist_name name,prompt,prompt_model promptModel,image_model imageModel,cost_usd costUsd,updated_at updatedAt
    FROM playlist_custom_covers ORDER BY updated_at DESC`).all();
  return {rows:rows.results||[]};
}

export async function playlistCoverImage(env:CoverEnv,key:string){
  const row=await env.DB.prepare('SELECT image_base64 base64,mime_type mime FROM playlist_custom_covers WHERE playlist_key=?1').bind(fold(key).slice(0,300)).first<{base64:string;mime:string}>();
  if(!row)return new Response('Not found',{status:404,headers:{'access-control-allow-origin':'*'}});
  const bytes=Uint8Array.from(atob(row.base64),char=>char.charCodeAt(0));
  return new Response(bytes,{headers:{'content-type':row.mime,'cache-control':'private, max-age=86400','access-control-allow-origin':'*'}});
}


export async function generateAlbumCover(env:CoverEnv, artist:string, album:string, origin:string){
  if(!artist||!album||artist.length>300||album.length>300||/[\x00-\x1f]/.test(artist+album))
    return {ok:false as const,status:400,error:'invalid_album'};
  const {results:tracks}=await env.DB.prepare(`
    SELECT id,title,artist,album,year,genre FROM tracks
    WHERE COALESCE(NULLIF(album_artist,''),artist)=?1 AND album=?2 ORDER BY id
  `).bind(artist,album).all<{id:string;title:string}>();
  const generated=await generatePlaylistCover(env,{
    playlistName:album,artists:[artist],albums:[album],trackCount:tracks.length,tracks
  },'album');
  if(!generated.ok)return generated;
  const image=parsedImage(generated.image);
  if(!image)return {ok:false as const,status:502,error:'invalid_album_cover_image'};
  const key=artist+'\u001f'+album;
  const id=crypto.randomUUID();
  const imageBase=new URL('/album-covers/image/',origin).href;
  const saved=await env.DB.batch<{url:string}>([
    env.DB.prepare(`INSERT INTO album_cover_images(album_key,image_id,mime,image) VALUES(?,?,?,?)
      ON CONFLICT(album_key) DO UPDATE SET mime=excluded.mime,image=excluded.image`)
      .bind(key,id,image.mime,image.bytes),
    env.DB.prepare(`INSERT INTO artwork(kind,key,url,source,fetched_at) SELECT 'album',album_key,? || image_id || '?v=' || ?, 'generated',datetime('now') FROM album_cover_images WHERE album_key=?
      ON CONFLICT(kind,key) DO UPDATE SET url=excluded.url,source=excluded.source,fetched_at=excluded.fetched_at`).bind(imageBase,id,key),
    env.DB.prepare("SELECT url FROM artwork WHERE kind='album' AND key=?").bind(key),
  ]);
  return {ok:true as const,url:saved[2].results[0].url,trackIds:tracks.map(track=>track.id)};
}

export async function generateGenreCover(env:CoverEnv, genre:string, displayName:string, origin:string){
  const cleanGenre=clean(genre,200);
  const label=clean(displayName||genre,200);
  if(!cleanGenre||/[\x00-\x1f]/.test(cleanGenre))
    return {ok:false as const,status:400,error:'invalid_genre'};
  const {results:tracks}=await env.DB.prepare(`
    SELECT id,title,COALESCE(NULLIF(album_artist,''),artist) artist,album,year,genre FROM tracks
    WHERE lower(trim(genre))=lower(trim(?1)) ORDER BY id LIMIT 30
  `).bind(cleanGenre).all<{id:string;title:string;artist:string;album:string;year:string;genre:string}>();
  const artists=[...new Set(tracks.map(t=>t.artist).filter(Boolean))].slice(0,12);
  const albums=[...new Set(tracks.map(t=>t.album).filter(Boolean))].slice(0,12);
  const generated=await generatePlaylistCover(env,{
    playlistName:label,artists,albums,trackCount:tracks.length,tracks
  },'genre');
  if(!generated.ok)return generated;
  const image=parsedImage(generated.image);
  if(!image)return {ok:false as const,status:502,error:'invalid_genre_cover_image'};
  const key='__genre__\u001f'+cleanGenre.toLowerCase().replace(/\s+/g,' ');
  const id=crypto.randomUUID();
  const imageBase=new URL('/album-covers/image/',origin).href;
  const saved=await env.DB.batch<{url:string}>([
    env.DB.prepare(`INSERT INTO album_cover_images(album_key,image_id,mime,image) VALUES(?,?,?,?)
      ON CONFLICT(album_key) DO UPDATE SET image_id=excluded.image_id,mime=excluded.mime,image=excluded.image`)
      .bind(key,id,image.mime,image.bytes),
    env.DB.prepare(`INSERT INTO artwork(kind,key,url,source,fetched_at) SELECT 'album',album_key,? || image_id || '?v=' || ?, 'generated',datetime('now') FROM album_cover_images WHERE album_key=?
      ON CONFLICT(kind,key) DO UPDATE SET url=excluded.url,source=excluded.source,fetched_at=excluded.fetched_at`).bind(imageBase,id,key),
    env.DB.prepare("SELECT url FROM artwork WHERE kind='album' AND key=?").bind(key),
  ]);
  return {ok:true as const,url:saved[2].results[0].url,key};
}

export async function albumCoverImage(env:CoverEnv,id:string){
  const row=await env.DB.prepare('SELECT mime,image FROM album_cover_images WHERE image_id=?').bind(id)
    .first<{mime:string;image:ArrayBuffer|number[]}>();
  if(!row)return new Response(null,{status:404});
  return new Response(new Uint8Array(row.image),{headers:{'content-type':row.mime,'cache-control':'public, max-age=31536000, immutable','access-control-allow-origin':'*'}});
}

export async function generateArtistCover(env:CoverEnv,artist:string,origin:string){
  if(!artist||artist.length>300||/[\x00-\x1f]/.test(artist))return {ok:false as const,status:400,error:'invalid_artist'};
  const {results:tracks}=await env.DB.prepare(`SELECT title,artist,album,year,genre FROM tracks
    WHERE COALESCE(NULLIF(album_artist,''),artist)=?1 COLLATE NOCASE ORDER BY id LIMIT 30`).bind(artist).all<{album:string}>();
  const generated=await generatePlaylistCover(env,{playlistName:artist,artists:[artist],albums:[...new Set(tracks.map(t=>t.album))],tracks,trackCount:tracks.length},'artist');
  if(!generated.ok)return generated;
  const image=parsedImage(generated.image);
  if(!image)return {ok:false as const,status:502,error:'invalid_artist_cover_image'};
  const id=crypto.randomUUID(),url=new URL('/artist-covers/image/'+id,origin).href;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO artist_cover_images(artist,image_id,mime,image) VALUES(?,?,?,?)
      ON CONFLICT(artist) DO UPDATE SET image_id=excluded.image_id,mime=excluded.mime,image=excluded.image`).bind(artist,id,image.mime,image.bytes),
    env.DB.prepare(`INSERT INTO artwork(kind,key,url,source,fetched_at) VALUES('artist',?,?,'generated',datetime('now'))
      ON CONFLICT(kind,key) DO UPDATE SET url=excluded.url,source=excluded.source,fetched_at=excluded.fetched_at`).bind(artist,url),
  ]);
  return {ok:true as const,url};
}
export async function artistCoverImage(env:CoverEnv,id:string){
  const row=await env.DB.prepare('SELECT mime,image FROM artist_cover_images WHERE image_id=?').bind(id).first<{mime:string;image:ArrayBuffer|number[]}>();
  if(!row)return new Response(null,{status:404});
  return new Response(new Uint8Array(row.image),{headers:{'content-type':row.mime,'cache-control':'public, max-age=31536000, immutable','access-control-allow-origin':'*'}});
}
