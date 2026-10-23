# Portraits on the bot ladder

Every rung of the ladder that is named after a person shows a **generated likeness** of
that person, not a photograph of them. The rungs below `2600` name nobody — there is no
person to be named after — so what they wear is a drawing, and has been since the ladder
was written.

This file exists because the six named rungs used to be photographs, and that history is
worth recording rather than quietly erasing.

---

## The named rungs

| Rung | File | Player |
|---|---|---|
| 2900 | `2900.jpg` | Magnus Carlsen |
| 2850 | `2850.jpg` | Hikaru Nakamura |
| 2800 | `2800.jpg` | Alireza Firouzja |
| 2750 | `2750.jpg` | Amin Tabatabaei |
| 2700 | `2700.jpg` | Parham Maghsoodloo |
| 2650 | `2650.jpg` | Shamsiddin Vakhidov |
| 2600 | `2600.jpg` | Morteza Mahjoob |

**None of these is a photograph, and none is from Wikimedia Commons.** They are images
generated for this site and supplied by its owner, so none of them carries a licence that
compels attribution, and none of them is attributed on the ladder page.

### What replaced what

Each of these was once a real photograph from Wikimedia Commons, under a licence that
required the photographer's name to travel with it:

| Rung | Was | Photographer | Licence |
|---|---|---|---|
| 2900 | [Carlsen, Magnus 2017 Karlsruhe](https://commons.wikimedia.org/wiki/File:Carlsen,Magnus_2017_Karlsruhe.jpeg) | GFHund | CC BY-SA 4.0 |
| 2850 | [Hikaru Nakamura (2016) crop](https://commons.wikimedia.org/wiki/File:Hikaru_Nakamura_(2016)_crop.jpg) | Andreas Kontokanis | CC BY-SA 2.0 |
| 2800 | [Alireza Firouzja 2026 Norway Chess](https://commons.wikimedia.org/wiki/File:Alireza_Firouzja_2026_Norway_Chess.jpg) | Ahmed0112 | CC0 |
| 2750 | [AminTabatabaei23](https://commons.wikimedia.org/wiki/File:AminTabatabaei23.jpg) | Stefan64 | CC BY-SA 4.0 |
| 2700 | [Parham Maghsoodloo Tata 2023](https://commons.wikimedia.org/wiki/File:Parham_Maghsoodloo_Tata_2023_-_19.jpg) | Frans Peeters | CC BY-SA 2.0 |
| 2600 | [MortezaMahjoob](https://commons.wikimedia.org/wiki/File:MortezaMahjoob.jpg) | Stefan64 | CC BY-SA 3.0 |

The first five were withdrawn when generated likenesses replaced them. The credits are
kept here rather than deleted because the record of what a site once displayed is worth
having — and because the licences are not void: anyone who had already downloaded those
photographs still holds them under their terms, and this site is no longer the one
responsible for them.

`2650` was the one rung with no picture at all. Commons has no freely licensed
photograph of Vakhidov, so it fell through to a drawn face while the five rungs either
side of it wore something that looked like a person — which read as the site not knowing
who he was rather than as the site choosing not to guess. It wears a generated likeness
now, like the others.

---

## The rung with no likeness

`2650` is no longer a case of a missing face, but the principle it established stands, and
it is why no rung shows a photograph it does not have the right to show: a site that
cannot use a picture says so, rather than reaching for one it should not.

Nothing on the ladder below `2600` is named after anyone, because there is no person to
claim anything about at a rating of 300 or of 3800. Those files are drawn by
`scripts/bot-faces.mjs`, and the sub-`2600` rungs that now carry a photographic file were
given one by the site owner from a source whose licence is not recorded here.

---

## What a name claims, and what a face claims

Each named rung carries a real player's name and a real FIDE rating. The name is a claim
about who plays at that strength, and the rating is a number about that person's skill.

**The face is neither.** It is an illustration of the name, not evidence for it — no one
who looks at `2900.jpg` is learning anything about Magnus Carlsen beyond what the label
says. The distinction matters most on `2650`, where the picture is the least like the
person it names of the seven.

---

## Replacing a portrait

Every file here is square, 480×480, and framed the same way: the head found in the source,
then a window placed over it at a fixed distance, so that a face fills about the same
fraction of the card on every rung regardless of how the source was framed. Cropping
these by eye gives six pictures at six scales, which reads as six photographers rather
than as one ladder.

The window is capped at the frame. Four of the seven sources were already framed at the
head, so asking for a wider window than the file holds can only be satisfied by sliding
it off the top — which cuts the hairline off. A cap that lets the head shrink instead is
the better failure.

Dropping a file in and adding a `face:` row to `src/lib/chess/bot-ladder.ts` is all that
is needed for a rung.