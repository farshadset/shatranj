# Chess piece sets

Most of the piece sets under `public/chess/pieces/` came from
[lichess-org/lila](https://github.com/lichess-org/lila), which republishes each set with its
author's attribution recorded in its own
[`COPYING.md`](https://github.com/lichess-org/lila/blob/master/COPYING.md).

Two are not from there. `cburnett` came from Wikimedia Commons instead, under a licence
lila does not use for it. `classic` is ours: it was drawn for this site rather than taken.

The same list, with the terms in plain language, is on the site's `/about` page — which is
where the licences that require attribution are actually satisfied for a reader.

## The sets we ship

| Set | Author | Licence | Commercial use |
|---|---|---|---|
| `rhosgfx` | RhosGFX | CC0-1.0 | ✅ no conditions |
| `chessnut` | Alexis Luengas | Apache-2.0 | ✅ with credit |
| `celtic` | Maurizio Monge | MIT | ✅ with credit |
| `spatial` | Maurizio Monge | MIT | ✅ with credit |
| `kosal` | Kosal Sen / Philatype | CC-BY-4.0 | ✅ with credit |
| `firi` | James Faure | CC-BY-4.0 | ✅ with credit |
| `cburnett` | Colin M. L. Burnett | BSD | ✅ with credit |
| `classic` | this site | CC0-1.0 | ✅ no conditions |

`rhosgfx` is CC0, which requires nothing at all, so it is not listed on the `/about` page:
a credit there would imply an obligation that does not exist. It is also the default,
because the default should be the choice that cannot be a mistake.

## `cburnett`, and why it is back

This set was removed once, on copyleft grounds. That removal was correct about the copy
that was taken — the one in lila ships under GPL — and wrong about the artwork.

Colin Burnett offered the piece set under several terms at the same time, and the
Wikimedia file pages list them together: GFDL, **CC BY-SA 3.0**, GPL and **BSD**. A
licence you may choose from is not the same as a licence you are stuck with, so the
copyleft terms were never the only option. `cburnett` is now taken from Wikimedia under
**BSD**, which asks for nothing except that the notice stays.

What BSD costs: the copyright line and the licence text have to survive. They live in
`cburnett/COPYING`, in a comment at the top of each SVG, and on `/about`.

What was changed in the files: a `viewBox`, which the originals do not carry, and that
comment. The drawing is untouched. That matters for the choice of licence — under
CC BY-SA 3.0 an edited version would have had to be shared under the same terms, and
under BSD it need not be.

## `classic`, which is ours

`classic` is the only set here that was drawn for this site rather than taken from
somewhere. It is six rendered PNGs rather than six SVGs — there is no vector behind it — and
it is the one set whose folder holds raster files.

It looks close to `cburnett`, because it was drawn to the same proportions. They are
unrelated files: `classic` is ours and carries no obligation, `cburnett` is Burnett's and
carries BSD's.

Its blacks are **not** an inversion of its whites. An inversion gives a black piece a white
outline, which haloes on a dark square and is the thing that gives a recoloured set away.
They are a remap of the three tones: the white body's black outline becomes a mid grey
outline, so the silhouette still reads on a dark square, and the body goes to a near-black
that does not sink into one. `scripts/build-classic-piece-set.py` rebuilds the whole set
from the six originals and is the place any change to those tones belongs.

It is deliberately **not** the default. The default stays `rhosgfx`, which is CC0, so that
the choice every existing player is moved onto can never be a licence mistake.

## The sets we deliberately do not ship

Two categories, for two different reasons. Both were true of this file at one point.

**Non-commercial.** `gioco`, `anarcandy`, and most of sadsnake1's sets in lila are
`CC BY-NC-SA 4.0`. (This is the one category where the choice of source does not help: a
non-commercial term is a non-commercial term whoever you took it from.) They look good and cost nothing to download, and they forbid
commercial use outright. Two of them shipped here before the licence was checked.

**Copyleft.** `merida` and `pirouetti` are GPL-2.0-or-later and AGPL-3.0. These do
**not** forbid commercial use — a picture beside an application is aggregation rather than
a derivative work, and the application itself would not be obliged to adopt the licence.
They were removed anyway, as a deliberate risk decision rather than a legal requirement:
keeping the artwork under terms that were merely defensible is a smaller thing to explain
than keeping artwork whose terms were argued about.

`cburnett` was on this list too, and no longer is. It is the same decision correctly
reached by a different route: the set is multiply licensed, so taking it from Wikimedia
under BSD rather than from lila under GPL leaves nothing to argue about. See the section
on it above.

## Changing a set

Check the licence **before** it goes in:

1. Drop the folder in under `public/chess/pieces/<id>/`.
2. Add it to `PIECE_SKINS` in `src/lib/chess/piece-skins.ts`, with `needsCredit` set to
   whether the licence requires naming the author. `false` keeps it off the `/about` page.
   If the files are not SVGs, set `fileType` — `pieceImagePath` builds the extension from
   the entry, and getting it wrong is a broken image rather than an error.
3. Add a row to the table above, and to `LICENSE_LINKS` in
   `src/lib/chess/piece-licenses.ts` if the licence is not already there.

A set that cannot be used commercially cannot be taken back out once players have saved
it: the choice lives in their `localStorage`, and the picker will happily offer a folder
that is not on disk.