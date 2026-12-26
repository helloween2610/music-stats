CREATE TABLE album_cover_images (
  album_key TEXT PRIMARY KEY,
  image_id TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  image BLOB NOT NULL
);
