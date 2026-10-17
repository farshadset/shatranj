#!/usr/bin/env python3
"""
Builds the `classic` chess piece set from the six rendered whites in ~/Desktop/mohre.

The set is drawn the way chess.com draws one: a white body, a black outline and one
flat grey shading shape. The blacks are therefore not an inversion of the whites — an
inversion would give a black piece a white outline, which reads as a halo on a dark
square and is the thing that gives a recoloured set away. They are a remap of the three
tones instead, which is also how a real black set is drawn: a near-black body, a mid
grey outline so the silhouette still reads on a dark square, and a lighter grey where
the shading was.

The remap runs on luminance rather than on exact hex values, because the renders come
with anti-aliased edges and near-duplicate tones (#FEFEFE beside #FFFFFF, #010101 beside
#000000). Matching exact values would leave those pixels untouched and band the outline.

Files are renamed to the codes the app uses — `wP`, `bK` and so on — because
`piece-skins.ts` looks them up by that spelling and a wrong one is a silent broken
image rather than an error.

Run from the project root:  python3 scripts/build-classic-piece-set.py
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

SOURCE = Path.home() / "Desktop" / "mohre"
DESTINATION = Path("public/chess/pieces/classic")
CANVAS = 1024

# How much of the canvas height the set's tallest piece fills. The lila sets run between
# 71% and 92%; this set is shorter than all of them, so a piece on a card or a board reads
# as undersized even when its height is in range.
FILL_OF_CANVAS = 0.86

# How much wider than tall the pieces are drawn, on top of their own proportions.
#
# The renders came out slender — about 0.58 as wide as they are tall, where the lila sets
# run 0.75 to 0.95 — so the set read as thin next to every other choice even once the
# height matched. Scaling the two axes independently is what puts it in the same family,
# and it is baked into the files rather than done at render time so that the board, the
# picker, the move list and the captured row cannot each end up with their own idea of
# how wide a classic piece is.
WIDTH_STRETCH = 1.55

# What actually gets written. The board draws a piece at about 56 CSS px, so a 2x display
# wants 112 — 512 is four times that, and the renders at 1024 are eight times the largest
# square the piece will ever occupy in a square.
OUTPUT_SIZE = 512

# Flat art with three tones and a soft edge needs almost no palette. Cutting to 24 takes a
# piece from about 200 KB to about 3 KB, which is the difference between a set a player
# downloads in one go and one they download a piece at a time.
PALETTE_COLOURS = 24

# The file on disk, and the code `piece-skins.ts` asks for.
FILES = {
    "sarbaz": "P",
    "asb": "N",
    "fil": "B",
    "ghale": "R",
    "vazir": "Q",
    "shah": "K",
}

# The three tones of the white set, and where each one goes on a black piece.
#
# The order is inverted, and that is the whole point. In the white set the body is the
# brightest thing and the outline the darkest; in a black set the body is the darkest and
# the outline is the light edge that keeps the silhouette readable on a dark square. So
# luminance runs the other way: the black outline becomes the light outline.
#
# `outline` is grey rather than white on purpose — a white outline haloes on a dark
# square — and `body` is #1A1A1E rather than #000000 so a black piece does not sink
# into a dark square.
BLACK_TONES = {
    "body": (0x1A, 0x1A, 0x1E),
    "shading": (0x5E, 0x5E, 0x66),
    "outline": (0xB0, 0xB0, 0xB8),
}

# Where the three tones of the white set sit along a luminance scale of 0 to 1. The white
# body is at 1, the outline at 0, and the grey shading shape at #BBBBBB — a luminance of
# 0.73. These are the stops the ramp is built around.
SHADING_POSITION = 0.733


def recolour(white: Image.Image) -> Image.Image:
    """Runs the white set's three tones onto the black set's three.

    Only pixels the piece actually covers are touched. The renders already have their
    green keyed away, so a transparent pixel is transparent in both sets and its colour
    channels are irrelevant — but the semi-transparent ones along the outline are not,
    because they are what the anti-aliasing is made of.
    """
    image = np.asarray(white.convert("RGBA")).astype(np.float64)
    rgb, alpha = image[..., :3], image[..., 3:4]

    # Luminance is what carries the tones here: the set is effectively greyscale, so a
    # luminance ramp lands each tone on its partner and leaves the anti-aliased ramp
    # between them smooth, which an exact-hex match would not.
    luminance = rgb @ np.array([0.2126, 0.7152, 0.0722])
    covered = alpha > 0

    body = np.array(BLACK_TONES["body"], dtype=np.float64)
    shading = np.array(BLACK_TONES["shading"], dtype=np.float64)
    outline = np.array(BLACK_TONES["outline"], dtype=np.float64)

    # Turned upside down: the white body is the brightest thing in the source and the
    # black outline the darkest, and on a black piece those two swap places. Position 0
    # is now the white body and position 1 the outline.
    stops = np.array([0.0, SHADING_POSITION, 1.0])
    colours = np.stack([body, shading, outline])
    position = np.clip(1.0 - luminance / 255.0, 0.0, 1.0)
    upper = np.searchsorted(stops, position, side="left")
    lower = np.clip(upper - 1, 0, 1)
    span = np.where(stops[upper] - stops[lower] == 0, 1.0, stops[upper] - stops[lower])
    t = (position - stops[lower]) / span

    painted = colours[lower] * (1 - t[..., None]) + colours[upper] * t[..., None]
    rgb = np.where(covered, painted, rgb)

    out = np.concatenate([rgb, alpha], axis=2)
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGBA")


def bounds(image: Image.Image) -> tuple[int, int, int, int]:
    """The piece's drawn extent: `left, top, right, bottom`, exclusive on the right."""
    alpha = np.asarray(image.getchannel("A"))
    ys, xs = np.nonzero(alpha > 8)
    if xs.size == 0:
        raise ValueError("the image has nothing drawn on it")
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def normalise(images: dict[str, Image.Image]) -> dict[str, Image.Image]:
    """Scales the set as one thing and re-pads it onto one square canvas.

    The renders leave a lot of empty canvas around the pieces, and the board draws a piece
    with `h-full w-full` — the image fills the square, so whatever padding is in the file
    is padding on the board too, and the set reads smaller than the ones taken from lila.

    The crop is taken across all six together rather than one at a time, because a
    per-piece tight crop would make the pawn as tall as the king. Sharing it keeps the
    height differences the renders got right: the pawn and the rook stay shorter.

    The scale is set by height and not by width. These pieces are slender — about 0.57 as
    wide as they are tall — where the lila sets run 0.75 to 0.95, so the height is the
    dimension that can be filled without pushing a piece out of the canvas. Widening them
    to match would mean stretching them, and a stretched piece reads as a mistake long
    before it reads as a size.
    """
    box = [bounds(image) for image in images.values()]
    left = min(b[0] for b in box)
    top = min(b[1] for b in box)
    right = max(b[2] for b in box)
    bottom = max(b[3] for b in box)

    shared_height = bottom - top
    # Every piece is scaled by the same factor, so the height differences the renders got
    # right survive. The canvas stays at CANVAS and the scale is chosen so the tallest
    # piece lands on FILL_OF_CANVAS of it — the other way round, sizing the canvas to the
    # piece, fills it completely every time and makes the number mean nothing.
    target_height = FILL_OF_CANVAS * CANVAS
    scale_y = target_height / shared_height
    scale_x = scale_y * WIDTH_STRETCH
    side = CANVAS

    out: dict[str, Image.Image] = {}
    for stem, image in images.items():
        l, t, r, b = bounds(image)
        piece = image.crop((l, t, r, b))
        resized = piece.resize(
            (max(1, round(piece.width * scale_x)), max(1, round(piece.height * scale_y))),
            Image.LANCZOS,
        )
        # Centred across, and flush to the bottom, so every base lands on one line.
        canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        canvas.alpha_composite(resized, ((side - resized.width) // 2, side - resized.height))
        out[stem] = canvas

    return out


def write(image: Image.Image, name: str) -> None:
    """Downscales and quantises, then writes.

    Quantising an RGBA image with FASTOCTREE keeps the alpha, which matters: the outline
    is a colour, not a hole, and a mode that dropped alpha would put a square of
    background inside the piece.
    """
    small = image.resize((OUTPUT_SIZE, OUTPUT_SIZE), Image.LANCZOS)
    small.quantize(colors=PALETTE_COLOURS, method=Image.FASTOCTREE).save(
        DESTINATION / name, optimize=True
    )
    print(f"{name}  {(DESTINATION / name).stat().st_size // 1024} KB")


def main() -> int:
    if not SOURCE.is_dir():
        print(f"no source folder at {SOURCE}", file=sys.stderr)
        return 1
    DESTINATION.mkdir(parents=True, exist_ok=True)

    loaded: dict[str, Image.Image] = {}
    for stem in FILES:
        path = SOURCE / f"{stem}.png"
        if not path.is_file():
            print(f"missing {path}", file=sys.stderr)
            return 1
        image = Image.open(path)
        if image.size != (CANVAS, CANVAS):
            print(f"{path.name} is {image.size}, expected {CANVAS}x{CANVAS}", file=sys.stderr)
            return 1
        loaded[stem] = image

    prepared = normalise(loaded)

    for stem, code in FILES.items():
        white = prepared[stem]
        write(white, f"w{code}.png")
        write(recolour(white), f"b{code}.png")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
