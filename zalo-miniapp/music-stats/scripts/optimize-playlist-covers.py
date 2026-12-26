#!/usr/bin/env python3
"""Build fixed, low-memory playlist cover assets without changing their artwork."""

from pathlib import Path
from shutil import copy2

from PIL import Image, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public" / "playlist-covers"
SOURCES = ROOT / "design-handoff" / "playlist-cover-sources"
SQUARE = 512
TILE_HEIGHT = 655
FOOTER_HEIGHT = TILE_HEIGHT - SQUARE


def save_jpeg(image: Image.Image, path: Path) -> None:
    image.convert("RGB").save(
        path,
        format="JPEG",
        quality=82,
        optimize=True,
        progressive=True,
        subsampling="4:2:0",
    )


def footer_for(square: Image.Image) -> Image.Image:
    # Match the approved footer: extend the lower cover area, then blur and
    # gradually darken it. Blend the first rows back to the exact cover edge so
    # the square and footer remain visibly continuous.
    # Reflect from the exact lower edge. The first footer row therefore matches
    # the final square row instead of jumping to an earlier crop in the image.
    raw = square.crop((0, SQUARE - FOOTER_HEIGHT, SQUARE, SQUARE)).transpose(
        Image.Transpose.FLIP_TOP_BOTTOM
    )
    blurred = raw.filter(ImageFilter.GaussianBlur(8.0))
    pixels = Image.new("RGBA", (SQUARE, FOOTER_HEIGHT), (4, 6, 10, 0))
    alpha = Image.new("L", (1, FOOTER_HEIGHT))
    alpha.putdata(
        [
            round(18 + (120 - 18) * (y / max(1, FOOTER_HEIGHT - 1)) ** 1.15)
            for y in range(FOOTER_HEIGHT)
        ]
    )
    pixels.putalpha(alpha.resize((SQUARE, FOOTER_HEIGHT)))
    darkened = Image.alpha_composite(blurred.convert("RGBA"), pixels).convert("RGB")
    seam = Image.new("L", (1, FOOTER_HEIGHT), 255)
    seam.putdata([round(255 * min(1, y / 38)) for y in range(FOOTER_HEIGHT)])
    return Image.composite(darkened, raw, seam.resize((SQUARE, FOOTER_HEIGHT)))


def main() -> None:
    SOURCES.mkdir(parents=True, exist_ok=True)
    files = sorted(
        path for path in PUBLIC.glob("*.jpg") if not path.name.endswith("-tile.jpg")
    )
    if not files:
        raise SystemExit("No playlist cover JPEGs found")
    for path in files:
        source = SOURCES / path.name
        if not source.exists():
            copy2(path, source)
        with Image.open(source) as opened:
            image = opened.convert("RGB")
        square = image.resize((SQUARE, SQUARE), Image.Resampling.LANCZOS)
        tile = Image.new("RGB", (SQUARE, TILE_HEIGHT))
        tile.paste(square, (0, 0))
        tile.paste(footer_for(square), (0, SQUARE))
        save_jpeg(square, path)
        save_jpeg(tile, path.with_name(f"{path.stem}-tile.jpg"))
        print(f"{path.name}: {image.size} -> {square.size}, tile {tile.size}")


if __name__ == "__main__":
    main()
