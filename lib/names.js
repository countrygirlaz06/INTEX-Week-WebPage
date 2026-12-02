// Names are stored in three columns (first_name, optional middle_name, last_name) on both
// users and inquiries. These helpers keep the "how do we show / match a name" decision in one place.

// SQL for the display name, e.g. fullNameSql('u') -> concat_ws(' ', u.first_name, u.middle_name, u.last_name).
// concat_ws skips NULLs, so a missing middle name doesn't leave a double space.
function fullNameSql(alias) {
  const a = alias ? `${alias}.` : '';
  return `concat_ws(' ', ${a}first_name, ${a}middle_name, ${a}last_name)`;
}

// SQL that is true when a typed name ($n) matches a person as "first last" OR "first middle last",
// ignoring capital letters and extra spaces. Used where a name is the only thing we have to go on
// (the field app's "Your name" box, the site's named contact).
function nameMatchesSql(alias, param) {
  const a = alias ? `${alias}.` : '';
  const typed = `lower(regexp_replace(trim(${param}), '\\s+', ' ', 'g'))`;
  return `(lower(concat_ws(' ', ${a}first_name, ${a}last_name)) = ${typed}
        OR lower(concat_ws(' ', ${a}first_name, ${a}middle_name, ${a}last_name)) = ${typed})`;
}

// Splits one typed name into parts for the command-line tools: first word = first name,
// last word = last name, anything between = middle name. Returns null with fewer than two words.
function splitName(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  return { first: words[0], middle: words.slice(1, -1).join(' ') || null, last: words[words.length - 1] };
}

module.exports = { fullNameSql, nameMatchesSql, splitName };
