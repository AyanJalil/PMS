const { invalid } = require("./http");
const { str } = require("./validate");

const MAX_COMPANIES = 100;

// A vendor's company list: trimmed, no blanks, no duplicates (case ignored), sorted.
exports.readCompanies = (list) => {
  if (!Array.isArray(list)) invalid("Companies must be a list");
  const seen = new Map();
  for (const c of list) {
    const name = str(c);
    if (!name) continue;
    if (name.length > 80) invalid(`Company name "${name.slice(0, 20)}…" is too long`);
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  if (seen.size > MAX_COMPANIES) invalid(`At most ${MAX_COMPANIES} companies`);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
};
