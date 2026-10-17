/**
 * The chess piece sets a player can pick from.
 *
 * A set is a folder of twelve SVGs under `public/chess/pieces/<id>/`, named
 * `wP.svg`, `bK.svg` and so on — the same convention lila uses, which is where these
 * came from and the reason the naming did not have to be invented.
 *
 * Kept apart from `piece-skin-preference.ts` for the reason `board-skins.ts` is kept
 * apart from `board-skin-preference.ts`: this module describes the sets and is safe to
 * import from anywhere, including a server component, while the other one talks to
 * `window` and cannot be.
 *
 * `pieces` is built once here rather than written out per set. Six sets is seventy-two
 * paths, and a table that long has a typo in it somewhere; the alternative is a folder
 * name and a loop, which cannot disagree with the files actually on disk.
 */

export interface PieceSkin {
  id: string
  /** Shown in the picker. */
  label: string
  /**
   * The extension the files in this set's folder carry.
   *
   * Everything taken from lila is SVG, so that is the default and a set that says nothing
   * gets it. `classic` is ours and was rendered rather than drawn, which means a raster
   * file: there is no vector behind it to save. Worth a field rather than a second
   * convention, because the extension is part of the path and a wrong one is a silent
   * broken image.
   */
  fileType?: 'svg' | 'png'
  /** Who drew them, for the credits file and for anyone who needs to know. */
  credit: string
  /** SPDX-ish identifier, as the credits page shows it. */
  license: string
  /**
   * Whether the licence requires us to name the author.
   *
   * CC0 does not: it is a public-domain dedication and asks for nothing, so putting a
   * set in the credits because nobody would be offended by an extra line would be a
   * credit that implies an obligation where there is none. Everything else here does.
   */
  needsCredit: boolean
}

export const PIECE_SKINS: PieceSkin[] = [
  {
    id: 'rhosgfx',
    label: 'رِوس‌جی‌اف‌ایکس',
    credit: 'RhosGFX',
    license: 'CC0-1.0',
    /** Nothing is asked of us for CC0, so it needs no credits entry. */
    needsCredit: false,
  },
  {
    id: 'chessnut',
    label: 'چس‌نات',
    credit: 'Alexis Luengas',
    license: 'Apache-2.0',
    needsCredit: true,
  },
  {
    id: 'celtic',
    label: 'سلتیک',
    credit: 'Maurizio Monge',
    license: 'MIT',
    needsCredit: true,
  },
  {
    id: 'spatial',
    label: 'اسپیشال',
    credit: 'Maurizio Monge',
    license: 'MIT',
    needsCredit: true,
  },
  {
    id: 'kosal',
    label: 'کوسال',
    credit: 'Kosal Sen / Philatype',
    license: 'CC-BY-4.0',
    needsCredit: true,
  },
  {
    id: 'firi',
    label: 'فیری',
    credit: 'James Faure',
    license: 'CC-BY-4.0',
    needsCredit: true,
  },
  {
    // Taken from Wikimedia rather than from lila, and that is the whole point of it. The
    // lila copy of this set ships under GPL, which is why `ATTRIBUTIONS.md` records cburnett
    // as removed on copyleft grounds; the artwork itself is multiply licensed, and the
    // author offered BSD alongside the copyleft terms. Taking BSD means the set can ship
    // with nothing asked of us but the notice, which `COPYING` in the folder and the
    // /about page both carry.
    id: 'cburnett',
    label: 'chess.com',
    credit: 'Colin M. L. Burnett',
    license: 'BSD',
    needsCredit: true,
  },
  {
    // Ours, and the only set here that was not taken from elsewhere. Drawn for this site to
    // the proportions chess.com uses, then keyed and recoloured — the blacks are a remap
    // of the three tones rather than an inversion, which `scripts/build-classic-piece-set.py`
    // does. It is not the default: the default stays CC0 so it can never be a licence
    // mistake.
    id: 'classic',
    label: 'کلاسیک',
    fileType: 'png',
    credit: 'این سایت',
    license: 'CC0-1.0',
    needsCredit: false,
  },
]

/**
 * The set a player gets before they choose.
 *
 * CC0 rather than something prettier on purpose. This is the set every existing player
 * will be moved onto the moment the choice they had stored stops being one we ship, and
 * it is the one with no licence obligation attached to it, so the default is the choice
 * that cannot be a mistake.
 */
export const DEFAULT_PIECE_SKIN_ID = 'rhosgfx'

/** Whether a set with this id is one we ship. Guards a stored value from going stale. */
export function isKnownPieceSkin(id: string): boolean {
  return PIECE_SKINS.some((skin) => skin.id === id)
}

/**
 * The piece codes the app passes around, in the same order every set names its files.
 *
 * Lower case, because that is what `PieceCode` has always been — `wk`, `bP` mixed case
 * would mean a table keyed by a convention nothing else in the app uses. Turning one into
 * a filename is this module's job and nothing else's.
 */
export const PIECE_CODES = ['wk', 'wq', 'wr', 'wb', 'wn', 'wp', 'bk', 'bq', 'br', 'bb', 'bn', 'bp'] as const

/**
 * Every piece path for one set, keyed by the piece codes the app already uses.
 *
 * `PieceCode` is what the board, the move list and the captured row all speak, so this
 * is the one place that turns a set name into paths and every caller stays the same.
 */
export function pieceImagePath(skinId: string, code: string): string {
  const set = PIECE_SKINS.find((skin) => skin.id === skinId)
    ?? PIECE_SKINS.find((skin) => skin.id === DEFAULT_PIECE_SKIN_ID)
  return `/chess/pieces/${set?.id ?? DEFAULT_PIECE_SKIN_ID}/${code}.${set?.fileType ?? 'svg'}`
}

/**
 * Turns an app piece code into the file name that set uses.
 *
 * `wk` becomes `wK`, not `Wk`: the colour is lower case and the kind is capitalised, and
 * it has to be exactly the name on disk or every piece is a broken image. This is the one
 * place that knows both spellings, because a mismatch here is silent — the path is simply
 * a string, and a string that points at nothing renders as an empty `<img>`.
 */
export function pieceFileName(code: string): string {
  return `${code[0] ?? ''}${code.slice(1).toUpperCase()}`
}

/** The same, as a whole lookup table, for callers that would otherwise build one inline. */
export function pieceImagesFor(skinId: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const code of PIECE_CODES) {
    out[code] = pieceImagePath(skinId, pieceFileName(code))
  }
  return out
}