import slugify from '@sindresorhus/slugify';

/** The words of a title or a name as an address shows them. Other scripts are spelled in a–z, or left out when they cannot be. */
export function slug(title) {
  let words;
  // It refuses text with over 100 accents on one letter.
  try { words = slugify(title, { decamelize: false }); } catch { return ''; }
  return words.length > 60 ? words.slice(0, 61).replace(/-[^-]*$/, '') : words;
}
