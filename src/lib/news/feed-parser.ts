/**
 * Reading RSS and Atom.
 *
 * Hand-written rather than pulled from a package, because the only two shapes here are
 * RSS 2.0 and Atom and both fit in a page, while a parser dependency would be one more
 * thing to install, audit and keep in step with a Node version this project does not get
 * to choose. Everything below is ordinary string work over the document text; there is no
 * step that assumes well-formed input beyond what the feeds actually send.
 *
 * Feeds are third-party text, so nothing here throws on malformed markup. A feed that is
 * cut off mid-item loses that item and keeps the rest, which is the difference between a
 * slightly short feed and no feed at all.
 */

/** An item as it comes out of a feed, before any translation. */
export interface FeedItem {
  title: string;
  /** The body as the publisher wrote it: HTML, possibly with the full article in it. */
  summary: string;
  link: string;
  /** ISO 8601, or null when the feed gave a date this could not read. */
  publishedAt: string | null;
  /**
   * A picture the feed itself pointed at, or null when it did not.
   *
   * Read from the feed rather than from the article page: the card is on a page that
   * has not opened the story yet, and a card with a picture on it is a card a reader
   * can recognise without reading it.
   */
  imageUrl: string | null;
}

import { decodeEntities, stripMarkup } from "./html-text";

/** Drops a CDATA wrapper if the tag's content is wrapped in one. */
function unwrapCdata(value: string): string {
  const match = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(value.trim());
  return match ? match[1] : value;
}

/**
 * The contents of one tag inside a block of feed text.
 *
 * The tag name may carry a namespace prefix (`dc:creator`, `content:encoded`), which is
 * why the name is matched loosely rather than against a fixed list: matching the local
 * name alone is what lets one reader serve an RSS channel and a WordPress feed from the
 * same six lines.
 *
 * A self-closing tag is skipped. This is not a rare shape — `<atom:link href="…"/>`
 * appears in nearly every channel, and it can appear in an item too. Matched as an opening
 * tag it would swallow everything up to the *next* `</link>` and hand back a string of
 * markup, which then becomes the article's URL: the headline renders, and the link goes
 * nowhere.
 */
function readTag(block: string, tagName: string): string {
  const pattern = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?(?<!/)>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${tagName}>`,
    "i",
  );
  const match = pattern.exec(block);
  if (!match) return "";
  return decodeEntities(unwrapCdata(match[1])).trim();
}

/** Every `<item>` or `<entry>` block in the document, whichever the feed happens to use. */
function readItemBlocks(xml: string): string[] {
  const blocks: string[] = [];
  const pattern = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    blocks.push(match[2]);
  }
  return blocks;
}

/**
 * The URL of an item, from whichever of the three places the format allows it.
 *
 * Atom puts it in `<link href>`, RSS in `<link>`, and WordPress in both. Reading them in
 * that order keeps a feed that carries an Atom link but no RSS one from being dropped.
 *
 * The result has to look like a URL before it is believed. Everything above this point is
 * string matching over a document this did not write, and the worst it can produce is a
 * plausible-looking string of markup; a reader who taps through on that lands nowhere.
 * An unusable link is dropped with the item rather than shown as one.
 */
function readLink(block: string): string {
  const atomLink = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i.exec(block);
  const candidates = [
    atomLink ? decodeEntities(atomLink[1]).trim() : "",
    readTag(block, "link"),
    readTag(block, "guid"),
  ];

  for (const candidate of candidates) {
    // Only a guid is usable as a link when it looks like one, since plenty of feeds use a
    // bare id there.
    if (/^https?:\/\/\S+$/i.test(candidate)) return candidate;
  }
  return "";
}

/**
 * Every article in one feed document.
 *
 * A channel with no items is not an error, and neither is a document that is not a feed at
 * all: both come back as an empty list, and the caller decides what to do about it.
 */
/**
 * The picture an item carries, if it names one.
 *
 * Three shapes in the wild, in the order they are trusted: `media:content` and
 * `media:thumbnail`, which are the feed saying so directly, then an `<enclosure>` that
 * is an image, then the first `<img>` in the body — the last because a publisher that
 * puts a picture in its own text has said where the picture is, and it is cheaper than
 * opening the article to find out.
 */
function readImage(block: string, body: string): string | null {
  const direct =
    attributeOfTag(block, "media:content", "url") ||
    attributeOfTag(block, "media:thumbnail", "url") ||
    attributeOfTag(block, "enclosure", "url");
  if (direct && /^https?:\/\//i.test(direct.trim()))
    return decodeEntities(direct.trim());

  const inBody = /<img[^>]+src=["']([^"']+)["']/i.exec(body ?? "");
  if (!inBody) return null;
  const src = decodeEntities(inBody[1].trim());
  if (!/^https?:\/\//i.test(src)) {
    // A protocol-relative or root-relative picture is the publisher's own server, and
    // the host is not written down anywhere this list can check it against.
    return null;
  }
  return src;
}

/** The value of one attribute on the first tag of that name in a block. */
function attributeOfTag(
  block: string,
  tagName: string,
  attribute: string,
): string {
  const match = new RegExp(
    `<${tagName}\\b[^>]*\\b${attribute}=["']([^"']+)["']`,
    "i",
  ).exec(block);
  return match ? match[1] : "";
}

export function parseFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];

  for (const block of readItemBlocks(xml)) {
    const title = readTag(block, "title");
    const link = readLink(block);
    // An item with no title and no link is not an article a reader can be sent to, and
    // neither half is enough on its own: a headline with no destination cannot be opened.
    if (!title || !link) continue;

    // `content:encoded` holds the whole article where the feed carries it, and
    // `<description>` holds a teaser. The longer of the two is the one worth reading.
    const summarySource =
      readTag(block, "encoded") ||
      readTag(block, "description") ||
      readTag(block, "summary");

    items.push({
      title,
      summary: stripMarkup(summarySource),
      link,
      publishedAt: readDate(block),
      imageUrl: readImage(block, summarySource),
    });
  }

  return items;
}

/**
 * A feed date as an ISO string.
 *
 * `Date.parse` covers every format these publishers use — RFC 822 for RSS and RFC 3339 for
 * Atom both land in it — so the only work here is refusing what it did not understand.
 * An unreadable date becomes null rather than "now": showing an article from last month as
 * posted this morning is worse than showing no date at all.
 */
function readDate(block: string): string | null {
  const raw =
    readTag(block, "pubDate") ||
    readTag(block, "published") ||
    readTag(block, "updated");
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}
