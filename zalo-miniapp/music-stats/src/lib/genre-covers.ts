const GENRE_COVER_FILES: Record<string, string> = {
  'thrash metal': 'thrash-metal.jpg',
  'symp. folk metal': 'symphonic-folk-metal.jpg',
  'symphonic folk metal': 'symphonic-folk-metal.jpg',
  'viking / folk metal': 'viking-folk-metal.jpg',
  'viking/folk metal': 'viking-folk-metal.jpg',
  'symp. metal': 'symphonic-metal.jpg',
  'symphonic metal': 'symphonic-metal.jpg',
  'power metal': 'power-metal.jpg',
  'post-rock': 'post-rock.jpg',
  'nhac viet': 'nhac-viet.jpg',
  'instru. piano': 'instrumental-piano.jpg',
  'instrumental piano': 'instrumental-piano.jpg',
  'instru. metal': 'instrumental-metal.jpg',
  'instrumental metal': 'instrumental-metal.jpg',
  'blackened folk metal': 'blackened-folk-metal.jpg',
  'nhac tcs': 'nhac-tcs.jpg',
  'classical instru. metal': 'classical-metal.jpg',
  'classical metal': 'classical-metal.jpg',
  'nhac viet rap': 'viet-rap.jpg',
  'viet rap': 'viet-rap.jpg',
  'hr. 70s-80s': 'hard-rock-70s-80s.jpg',
  'hard rock 70s-80s': 'hard-rock-70s-80s.jpg',
  'post-rock vocal': 'post-rock-vocal.jpg',
  'folk ballad': 'folk-ballad.jpg',
  'hard rock': 'hard-rock.jpg',
  'hard rock*': 'hard-rock.jpg',
  'classical': 'classical.jpg',
  'heavy metal': 'heavy-metal.jpg',
  'pop': 'pop.jpg',
  'pop*': 'pop.jpg',
  'indie vn': 'indie-vn.jpg',
  'dark folk instru.': 'dark-folk-instrumental.jpg',
  'dark folk instrumental': 'dark-folk-instrumental.jpg',
  'dark folk': 'dark-folk-vocal.jpg',
  'dark folk vocal': 'dark-folk-vocal.jpg',
  'gothic rock': 'gothic-rock.jpg',
  'doom metal': 'doom-metal.jpg',
  'soundtrack instru.': 'soundtrack-instrumental.jpg',
  'soundtrack instrumental': 'soundtrack-instrumental.jpg',
  'rap dizz': 'rap-dizz.jpg',
  'gothic metal': 'gothic-metal.jpg',
  'post-black metal': 'post-black-metal.jpg',
  'melodeath neo-folk metal': 'melodic-neo-folk-metal.jpg',
  'melodic neo-folk metal': 'melodic-neo-folk-metal.jpg',
  'black metal': 'black-metal.jpg',
};

const GENRE_ACRONYMS = new Set(['tcs', 'hr', 'vn']);

const GENRE_ALIASES: Record<string, string> = {
  'folk metal': 'VIKING / FOLK METAL',
};

export function canonicalGenreName(genre?: string | null): string {
  const cleaned = String(genre || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return GENRE_ALIASES[cleaned.toLowerCase()] || cleaned;
}

export function formatGenreTitle(genre?: string | null): string {
  const cleaned = canonicalGenreName(genre);
  if (!cleaned) return '';
  return cleaned
    .toLowerCase()
    .replace(/([a-zà-ỹ0-9]+)/gi, word =>
      GENRE_ACRONYMS.has(word.toLowerCase())
        ? word.toUpperCase()
        : word.charAt(0).toUpperCase() + word.slice(1),
    );
}

export function genreArtworkKey(genre?: string | null): string {
  const key = String(genre || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `__genre__\u001f${key}`;
}

export function genreCoverUrl(genre?: string | null, artworkAlbums?: Record<string, string> | null): string | undefined {
  const key = String(genre || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const generated = artworkAlbums?.[`__genre__\u001f${key}`];
  if (generated) return generated;
  const file = GENRE_COVER_FILES[key];
  return file ? `./genre-covers/${file}?v=2` : undefined;
}
