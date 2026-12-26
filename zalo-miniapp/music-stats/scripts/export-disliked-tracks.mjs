import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const script = `
tell application "Music"
  set fieldSeparator to ASCII character 31
  set rowSeparator to ASCII character 30
  set rows to every track of library playlist 1 whose disliked is true
  set output to ""
  repeat with currentTrack in rows
    set output to output & (name of currentTrack) & fieldSeparator & (artist of currentTrack) & fieldSeparator & (album of currentTrack) & fieldSeparator & (persistent ID of currentTrack) & rowSeparator
  end repeat
  return output
end tell`;

const output = execFileSync('osascript', ['-e', script], { encoding: 'utf8' });
const items = output.trim().split('\u001e').filter(Boolean).map(row => {
  const [title, artist, album, persistentId] = row.split('\u001f');
  return { title, artist, album, persistentId };
});
const destination = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/disliked-tracks.json');
writeFileSync(destination, `${JSON.stringify({ source: 'Music.app', exportedAt: new Date().toISOString(), items })}\n`);
console.log(`Exported ${items.length} disliked tracks from Music.app.`);
