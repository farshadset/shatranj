/**
 * The board colour schemes a player can pick from.
 *
 * A scheme is four pairs rather than two colours, because the two square colours are
 * not the only things that have to change with them. The coordinates are printed in the
 * colour of the square they are *not* on, and the last-move wash and the check tint are
 * translucent overlays that have to stay visible over both squares. Change the squares
 * and leave those alone and the result reads as a mistake: the check tint that is clear
 * on a cream square is almost invisible on a dark one.
 *
 * The numbers each scheme is judged on are contrast ratios, and the pairs were chosen
 * against three thresholds: the two squares against each other (the grid has to be
 * readable), black on light and white on dark (the pieces have to be), and the dark
 * square against the page behind it (the board has to be an object on the page rather
 * than a hole in it).
 */

export interface BoardSkin {
  id: string
  label: string
  /** The paler of the two squares. Black pieces sit on it, so it must stay light. */
  light: string
  /** The darker of the two. White pieces sit on it. */
  dark: string
  /** Coordinate colour used on the light square: the dark square's colour. */
  coordinateOnLight: string
  /** Coordinate colour used on the dark square: the light square's colour. */
  coordinateOnDark: string
  /** Wash over the two squares the last move touched. */
  lastMoveOnLight: string
  lastMoveOnDark: string
  /** Wash over the square the king stands on when it is in check. */
  checkOnLight: string
  checkOnDark: string
  /** Wash over the square the player has picked up from. */
  selectedOnLight: string
  selectedOnDark: string
}

export const BOARD_SKINS: BoardSkin[] = [
  {
    id: 'olive',
    label: 'کلاسیک',
    // chess.com's own squares. Kept because a game moved between the two sites should
    // look like the same board, and because it is the one players arrive knowing.
    light: '#EEEED2',
    dark: '#759656',
    coordinateOnLight: '#759656',
    coordinateOnDark: '#EEEED2',
    lastMoveOnLight: 'rgba(214,176,26,0.45)',
    lastMoveOnDark: 'rgba(200,222,90,0.45)',
    checkOnLight: 'rgba(198,40,40,0.55)',
    checkOnDark: 'rgba(255,107,107,0.55)',
    selectedOnLight: 'rgba(20,85,30,0.31)',
    selectedOnDark: 'rgba(150,210,190,0.34)',
  },
  {
    id: 'petrol',
    label: 'نفتی',
    light: '#E8E2D4',
    dark: '#2F6A66',
    coordinateOnLight: '#2F6A66',
    coordinateOnDark: '#E8E2D4',
    lastMoveOnLight: 'rgba(14,116,144,0.38)',
    lastMoveOnDark: 'rgba(34,211,238,0.34)',
    checkOnLight: 'rgba(198,40,40,0.5)',
    checkOnDark: 'rgba(255,107,107,0.5)',
    selectedOnLight: 'rgba(20,85,30,0.26)',
    selectedOnDark: 'rgba(150,230,210,0.3)',
  },
  {
    id: 'slate',
    label: 'اسلات',
    light: '#CBD5E1',
    dark: '#475569',
    coordinateOnLight: '#475569',
    coordinateOnDark: '#CBD5E1',
    lastMoveOnLight: 'rgba(13,148,136,0.34)',
    lastMoveOnDark: 'rgba(45,212,191,0.32)',
    checkOnLight: 'rgba(185,28,28,0.5)',
    checkOnDark: 'rgba(252,165,165,0.5)',
    selectedOnLight: 'rgba(30,41,59,0.28)',
    selectedOnDark: 'rgba(203,213,225,0.28)',
  },
  {
    id: 'steel',
    label: 'فولادی',
    light: '#DCE7F0',
    dark: '#2C5878',
    coordinateOnLight: '#2C5878',
    coordinateOnDark: '#DCE7F0',
    lastMoveOnLight: 'rgba(8,145,178,0.34)',
    lastMoveOnDark: 'rgba(34,211,238,0.34)',
    checkOnLight: 'rgba(185,28,28,0.5)',
    checkOnDark: 'rgba(252,165,165,0.5)',
    selectedOnLight: 'rgba(23,58,88,0.26)',
    selectedOnDark: 'rgba(186,220,245,0.3)',
  },
]

/**
 * The scheme used when nothing is stored, and when the stored name is not one of them.
 *
 * `petrol` — the teal the site's own colours are built around, and the scheme the
 * board matches when it is not asked to be anything else. `olive` is the chess.com
 * green and stays on the list: a player who picked it keeps it, because a preference
 * that nobody chose is not a preference, and the default only applies to the board
 * nobody has an opinion about yet.
 *
 * Falls back rather than throwing: a preference is not worth refusing to draw a board
 * over, and a stale value from an older build should quietly become the default.
 */
export const DEFAULT_BOARD_SKIN_ID = 'petrol'

export function findBoardSkin(id: string | null | undefined): BoardSkin {
  // The default rather than the first entry: `BOARD_SKINS[0]` was the default only
  // while olive was it, and the day that changed this fallback quietly drew a
  // different board from the one every other caller had been promised.
  return (
    BOARD_SKINS.find((skin) => skin.id === id) ??
    BOARD_SKINS.find((skin) => skin.id === DEFAULT_BOARD_SKIN_ID) ??
    BOARD_SKINS[0]
  )
}