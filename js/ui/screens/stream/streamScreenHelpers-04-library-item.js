function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function optionalNumber(value) {
  if (value == null || value === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function normalizeLibraryItemType(value) {
  const normalized = cleanText(String(value || "")).toLowerCase();
  if (normalized === "tv" || normalized === "show" || normalized === "series") {
    return "series";
  }
  return normalized || "movie";
}

function parseYear(params = {}) {
  const direct = optionalNumber(params.year ?? params.playerReleaseYear);
  if (direct != null) {
    return Math.trunc(direct);
  }
  const match = String(params.releaseInfo || "").match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
}

function parseGenres(value) {
  if (Array.isArray(value)) {
    return value.map((entry) => cleanText(String(entry || ""))).filter(Boolean);
  }
  const text = cleanText(String(value || ""));
  if (!text) {
    return [];
  }
  return text
    .split(/[•,|]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function buildLibraryItemFromStreamParams(params = {}) {
  const source = params && typeof params === "object" ? params : {};
  const contentId = cleanText(String(source.itemId || source.id || ""));
  if (!contentId) {
    return null;
  }
  const itemType = normalizeLibraryItemType(source.itemType || source.type);
  const title =
    cleanText(source.itemTitle || source.playerTitle || source.title || source.name) ||
    contentId;
  const year = parseYear(source);
  const poster =
    cleanText(source.poster || source.landscapePoster || source.backdrop) || null;
  const background =
    cleanText(source.backdrop || source.landscapePoster || source.poster) || null;
  const imdbId =
    cleanText(source.imdbId || source.imdb_id) ||
    (/^tt\d+$/i.test(contentId) ? contentId : null);
  const imdbRatingValue =
    source.imdbRating == null || source.imdbRating === ""
      ? null
      : Number(source.imdbRating);
  return {
    itemId: contentId,
    itemType,
    imdbId,
    tmdbId: optionalNumber(source.tmdbId ?? source.tmdb_id),
    traktId: optionalNumber(source.traktId ?? source.trakt_id),
    title,
    poster,
    posterShape: source.posterShape || source.poster_shape || null,
    background,
    description: cleanText(source.description || source.itemDescription),
    releaseInfo: year ? String(year) : cleanText(String(source.releaseInfo || "")),
    imdbRating:
      imdbRatingValue != null && Number.isFinite(imdbRatingValue)
        ? imdbRatingValue
        : null,
    genres: parseGenres(source.genres),
    addonBaseUrl: cleanText(source.addonBaseUrl) || null,
    year
  };
}
