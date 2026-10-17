/**
 * Where the chess news comes from.
 *
 * Every one of these is a public RSS feed rather than a page that has to be pulled apart,
 * because a feed is a contract: the publisher states which fields it will provide and what
 * order they arrive in. A scraper pointed at the HTML news page breaks the moment the site
 * ships a redesign, and it breaks quietly — an empty feed rather than an error — which is
 * the worst way for it to break.
 *
 * The four are chosen to cover the parts of the sport people actually read about:
 * Chess.com covers the professional circuit day to day, ChessBase covers the European and
 * database side, FIDE is the governing body's own announcements, and The Guardian covers
 * chess as a sport and a culture rather than only as a competition.
 */

/**
 * A feed, and enough about its publisher to label an article without a second lookup.
 */
export interface NewsSource {
  /** Stable key used in the API payload and as the filter value on the client. */
  id: string
  /** The publisher's own name, kept in Latin script because that is how it brands itself. */
  name: string
  /** The same name in Persian, for the reader. */
  label: string
  /** Where a reader goes to read the article, and what the "read more" link points at. */
  homepage: string
  /** The feed itself. */
  feedUrl: string
  /**
   * The colour the source is tinted with in the feed.
   *
   * A plain string rather than a set of class names, because the same colour is needed in
   * three places that are all styled differently — a badge, a card edge and a header
   * wash — and a class name only carries to the one element it was written for.
   */
  accent: string
}

export const NEWS_SOURCES: NewsSource[] = [
  {
    id: 'chess-com',
    name: 'Chess.com',
    label: 'Chess.com',
    homepage: 'https://www.chess.com/news',
    feedUrl: 'https://www.chess.com/rss/news',
    accent: '#22d3ee',
  },
  {
    id: 'chessbase',
    name: 'ChessBase',
    label: 'ChessBase',
    homepage: 'https://en.chessbase.com/',
    feedUrl: 'https://chessbase.com/feed/',
    accent: '#a78bfa',
  },
  {
    id: 'fide',
    name: 'FIDE',
    label: 'فیده',
    homepage: 'https://www.fide.com/news',
    feedUrl: 'https://www.fide.com/feed',
    accent: '#34d399',
  },
  {
    id: 'guardian',
    name: 'The Guardian',
    label: 'گاردیان',
    homepage: 'https://www.theguardian.com/sport/chess',
    feedUrl: 'https://www.theguardian.com/sport/chess/rss',
    accent: '#f472b6',
  },
]

/**
 * The published order, which is the order of the array above.
 *
 * A map rather than repeated `find` calls at the three places a source is looked up by id.
 */
export const NEWS_SOURCE_BY_ID: Record<string, NewsSource> = NEWS_SOURCES.reduce(
  (byId, source) => {
    byId[source.id] = source
    return byId
  },
  {} as Record<string, NewsSource>
)