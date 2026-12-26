CREATE TABLE IF NOT EXISTS artist_cover_images (
  artist TEXT PRIMARY KEY,
  image_id TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  image BLOB NOT NULL
);
