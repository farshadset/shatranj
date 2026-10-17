/**
 * The licence texts, so the credits can link one.
 *
 * Kept beside the data rather than in the page so the page is about the site and the
 * list is about licences, and so the two can be checked against each other. A licence
 * link that 404s is worse than a licence named in full, and the set of licences here is
 * small enough to read.
 */
const LICENSE_LINKS: Record<string, { name: string; href: string }> = {
  'CC0-1.0': {
    name: 'CC0 1.0 Universal',
    href: 'https://creativecommons.org/publicdomain/zero/1.0/',
  },
  'Apache-2.0': {
    name: 'Apache License 2.0',
    href: 'https://www.apache.org/licenses/LICENSE-2.0',
  },
  MIT: { name: 'MIT License', href: 'https://opensource.org/license/mit' },
  'CC-BY-4.0': {
    name: 'CC BY 4.0',
    href: 'https://creativecommons.org/licenses/by/4.0/',
  },
  // Not a licence with a single canonical text of its own. The author offered this artwork
  // under several terms at once and the Wikimedia file pages list them together, so there
  // is one place that states all of them rather than a single link to pick.
  BSD: {
    name: 'BSD (also GFDL, CC BY-SA 3.0 and GPL)',
    href: 'https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces',
  },
}

/**
 * What each licence asks of us, in the words a reader needs.
 *
 * Written out rather than left to the licence text, because nobody reads a licence and
 * everybody should be able to tell whether their use of a picture is a problem. A credit
 * that says "Apache-2.0" is a fact; one that says "Apache-2.0 — استفاده‌ی تجاری مجاز است"
 * is an answer to the question they actually have.
 */
const LICENSE_TERMS: Record<string, string> = {
  'CC0-1.0': 'مالکیت عمومی؛ هیچ شرطی ندارد و ذکر نام هم لازم نیست.',
  'Apache-2.0': 'استفاده‌ی تجاری مجاز است؛ نام طراح و خودِ متن لایسنس باید ذکر شود.',
  MIT: 'استفاده‌ی تجاری مجاز است؛ فقط نام طراح و متن لایسنس باید بماند.',
  'CC-BY-4.0': 'استفاده‌ی تجاری مجاز است؛ باید نام طراح، لینک لایسنس و اینکه تغییری داده نشده ذکر شود.',
  BSD: 'استفاده‌ی تجاری مجاز است؛ فقط باید اعلان حق‌تکثیر و متن لایسنس بماند. برای این اثر نویسنده چند لایسنس را هم‌زمان پیشنهاد کرده و اینجا BSD انتخاب شده چون کم‌تعهدترین آن‌هاست.',
}

export { LICENSE_LINKS, LICENSE_TERMS }