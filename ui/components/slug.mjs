import slugify from '@sindresorhus/slugify';

/** The words of a title or a name as an address shows them. Other scripts are spelled in a–z, or left out when they cannot be. */
export function slug(title) {
  const words = slugify(title, { decamelize: false });
  return words.length > 60 ? words.slice(0, 61).replace(/-[^-]*$/, '') : words;
}
