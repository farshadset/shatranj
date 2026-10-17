# Portraits on the bot ladder

Six of the ladder's rungs are named after a real player. Four of those show a
photograph of that player from Wikimedia Commons, credited below; the top two,
`2850` and `2900`, show generated portraits supplied by the site owner instead,
and are described further down. The rungs below `2600` name no one, so there was no
photograph to use and they were drawn — see `bot-faces.mjs` — and most of them
still are. The twenty-one that now carry a photograph are listed separately below,
because where those photographs came from is not recorded.

## The photographs below 2600

The rungs under `2600` used to be drawn (`bot-faces.mjs`) and several still are.
All twenty-four of them now carry a photograph supplied by the site owner rather
than a drawn portrait, chosen at random and one to a rung so that no two names wear
the same face.

**Their licence is not recorded.** Everything else in this folder came from
Wikimedia Commons with a licence this file names, and the picker renders those
credits on the page. These rows carry no credit in the code, because none is known:
if the photographs are the owner's own work or their own generation, the credit
should say so, and until then `CREDITS.md` cannot claim they came from Commons.

## Licence

Every file named in the table below came from Wikimedia Commons and is used under
the licence named there.

**These credits are not shown on the ladder page.** The picker used to render a
photographer's name and licence under each card, but no card renders one now, so
this file is the only place the attribution survives. CC BY-SA asks for the
photographer's name and the licence to travel with the image; where the image is
displayed without them, this file is where the obligation is being met, and it is
meant to be read as part of the site rather than as an internal note. `2800` is CC0
and asks for nothing either way.

CC BY-SA also carries a share-alike condition: an adapted photograph must be
released under the same terms. Every file here is cropped (a square, for the
card) and resized, which is an adaptation, so the crops inherit the licence of
their source.

## Files

| Rung | File | Player | Photographer | Licence | Source |
|---|---|---|---|---|---|
| 2800 | `2800.jpg` | Alireza Firouzja | Ahmed0112 | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | [Commons](https://commons.wikimedia.org/wiki/File:Alireza_Firouzja_2026_Norway_Chess.jpg) |
| 2750 | `2750.jpg` | Amin Tabatabaei | Stefan64 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons](https://commons.wikimedia.org/wiki/File:AminTabatabaei23.jpg) |
| 2700 | `2700.jpg` | Parham Maghsoodloo | Frans Peeters | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0) | [Commons](https://commons.wikimedia.org/wiki/File:Parham_Maghsoodloo_Tata_2023_-_19.jpg) |
| 2600 | `2600.jpg` | Morteza Mahjoob | Stefan64 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons](https://commons.wikimedia.org/wiki/File:MortezaMahjoob.jpg) |

## The two top rungs

`2850` and `2900` are the strongest opponents on the ladder and the two a player
is most likely to pick, so they carry a portrait of the person rather than a
drawing. Both of those portraits are generated images supplied by the site owner,
in the same position as the sub-`2600` photographs above: they are not from
Commons and carry no CC BY-SA obligation.

What replaced them is worth recording. `2850` and `2900` each used to be a real
photograph of Hikaru Nakamura and Magnus Carlsen from Wikimedia Commons, under
CC BY-SA 2.0 and CC BY-SA 4.0 respectively. Those photographs were taken down when
the generated portraits replaced them, and their rows are gone from the table
above because a CC BY-SA credit naming a photographer and a licence for a
photograph that is no longer on the page would be a false attribution — it would
tell a reader that GFHund took a picture this site no longer displays.

**These are likenesses, not photographs of the people.** Both rungs carry the real
player's name and real FIDE rating, so the name on the card is a claim about who
plays at that strength, and the face beside it is an illustration of that claim
rather than evidence of it.

## The rung with no photograph

`2650` is named after Shamsiddin Vakhidov, and Commons has no freely licensed
photograph of him. Rather than use a photograph of somebody else, or scrape one
from a news site whose licence does not allow it, that rung falls through to the
drawn portrait like every unnamed rung does. The picker therefore shows the name
with no face beside it, which is the honest rendering: the site knows the rating
the name refers to and has not been given a picture of the person.

Dropping a `2650.jpg` into this directory and adding a row to
`src/lib/chess/bot-ladder.ts` is all that would be needed.

## Replacing a photograph

Every file is square, 480×480, cropped toward the top of the frame so the crop
lands on the face rather than the chest. A square centre-crop of a landscape
event photograph produced a jaw and, once, no head at all, which is why the
offset is not the centre.