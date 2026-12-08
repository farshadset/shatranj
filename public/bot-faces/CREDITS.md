# Portraits on the bot ladder

The ladder names no real person. Every rung carries a first name only. The seven rungs
that used to be named after real players now show the drawn portrait that
`scripts/bot-faces.mjs` derives from their rating; other rungs may still use
photographic faces supplied by the site owner.

The rungs at 2600 and above used to carry real players' names, FIDE ratings and
likenesses. Those identities were removed: a rung is a strength, not a claim about
somebody who never agreed to be on the ladder. The seven likeness files are kept out of
the served site in `docs/retired-bot-faces/` rather than deleted, because they are part of
this project's history.

---

## What the files once were

They started as photographs from Wikimedia Commons, under licences that required the
photographer's name to travel with them:

| Was | Photographer | Licence |
|---|---|---|
| [Carlsen, Magnus 2017 Karlsruhe](https://commons.wikimedia.org/wiki/File:Carlsen,Magnus_2017_Karlsruhe.jpeg) | GFHund | CC BY-SA 4.0 |
| [Hikaru Nakamura (2016) crop](https://commons.wikimedia.org/wiki/File:Hikaru_Nakamura_(2016)_crop.jpg) | Andreas Kontokanis | CC BY-SA 2.0 |
| [Alireza Firouzja 2026 Norway Chess](https://commons.wikimedia.org/wiki/File:Alireza_Firouzja_2026_Norway_Chess.jpg) | Ahmed0112 | CC0 |
| [AminTabatabaei23](https://commons.wikimedia.org/wiki/File:AminTabatabaei23.jpg) | Stefan64 | CC BY-SA 4.0 |
| [Parham Maghsoodloo Tata 2023](https://commons.wikimedia.org/wiki/File:Parham_Maghsoodloo_Tata_2023_-_19.jpg) | Frans Peeters | CC BY-SA 2.0 |
| [MortezaMahjoob](https://commons.wikimedia.org/wiki/File:MortezaMahjoob.jpg) | Stefan64 | CC BY-SA 3.0 |

They were later replaced by generated likenesses of the same people, and now by drawings.
The credits are kept because the licences are not void: anyone who downloaded those
photographs still holds them under their terms.

Some rungs below 2600 also carry photographic files supplied by the site owner from a
source whose licence is not recorded here. Those should be audited or replaced with the
drawn portraits before the site is offered commercially.

---

## Prompt for a new portrait

If a photographic-looking face is ever wanted again, generate a fictional one, never a
likeness of a real person. Square, 480×480, framed like the rest of the ladder:

> A friendly illustrated portrait avatar of a fictional chess player, head and shoulders,
> centered, square composition, warm flat lighting, clean dark teal background, semi-realistic
> digital painting style, expressive but neutral, no text, no logo, no resemblance to any real
> person, 480×480.

For each rung, vary only age, hair, clothing color and expression; keep the framing and the
background identical so the ladder reads as one set.

---

## Replacing a portrait

Every file here is square, 480×480, and framed the same way: the head found in the source,
then a window placed over it at a fixed distance, so that a face fills about the same
fraction of the card on every rung regardless of how the source was framed.

Dropping a file in and adding a `face:` row to `src/lib/chess/bot-ladder.ts` is all a rung
needs; a rung without one falls back to its drawing.
