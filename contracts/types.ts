// Shared types for contracts/openapi.yaml (v0.5.0). Keep the two in sync.

export type Bookmark = {
  id: number;
  url: string;
  title: string;
  /** ISO 8601, UTC */
  createdAt: string;
  /** Normalized tags in creation order; [] if none. Always present. */
  tags: string[];
  /**
   * Whether the bookmark is starred. Always present; false for new and
   * pre-favorites bookmarks. Changed only by PATCH /bookmarks/{id}.
   * Breaking in v0.4.0: required, so code that builds Bookmarks must set it.
   */
  favorite: boolean;
};

export type NewBookmark = {
  url: string;
  title: string;
  /**
   * Optional; omitted means []. Trimmed, blanks dropped, case-insensitive
   * duplicates merged (first spelling kept), then validated: at most
   * TAGS_MAX_COUNT tags, each at most TAG_MAX_LENGTH code points, no commas.
   */
  tags?: string[];
};

/**
 * Body of PATCH /bookmarks/{id}. Sets (does not toggle) the favorite state.
 * `favorite` is required and must be a JSON boolean; no other keys allowed.
 * Rejecting extra keys is deliberate (PATCH changes only `favorite`, so a body
 * like { title: "x" } must not be a silent no-op), unlike POST, which ignores
 * unknown keys.
 * 200 returns the updated Bookmark; 400 ValidationError (fields.id,
 * fields.favorite); 404 ValidationError with empty fields.
 */
export type BookmarkUpdate = {
  favorite: boolean;
};

/** Query parameters for GET /bookmarks. Filters combine with AND. */
export type ListBookmarksQuery = {
  /** Case-insensitive (ASCII) exact match on one tag. Percent-encode it. */
  tag?: string;
  /**
   * FAVORITE_FILTER_VALUE ("true") returns only favorites. Absent or "" means
   * no favorite filter; any other value (false, TRUE, " true", repeats,
   * brackets) is a 400 with fields.favorite. Matched exactly, no trimming.
   */
  favorite?: typeof FAVORITE_FILTER_VALUE | "";
  /**
   * Added in v0.5.0. Trimmed; absent, empty or whitespace-only means no search
   * (same response as v0.4.0). At most SEARCH_MAX_LENGTH code points after
   * trimming, else 400 with fields.search; a repeated or bracketed `search` is
   * also a 400. Split on runs of whitespace into terms; a bookmark matches when
   * every term is a substring of its title, its full stored url, or one of its
   * tags (a term never spans two fields or two tags). ASCII-only case folding;
   * every character is literal (no wildcards: `%`, `_`, `\` match themselves).
   * Percent-encode it (encodeURIComponent).
   */
  search?: string;
};

export type ValidationError = {
  error: {
    message: string;
    /**
     * Keys: url, title, tags (POST /bookmarks); id (DELETE and PATCH
     * /bookmarks/{id}); favorite (PATCH body, GET query); tag and search
     * (GET query).
     */
    fields: Partial<Record<string, string>>;
  };
};

export const TITLE_MAX_LENGTH = 200;
/** Max tags per bookmark, counted after normalization. */
export const TAGS_MAX_COUNT = 10;
/** Max characters (Unicode code points) per tag, after trimming. */
export const TAG_MAX_LENGTH = 30;
/** Separator used by the UI; not allowed inside a tag. */
export const TAG_SEPARATOR = ",";
/** The only value of the GET /bookmarks `favorite` query parameter that filters. */
export const FAVORITE_FILTER_VALUE = "true";
/**
 * Max characters (Unicode code points) of the GET /bookmarks `search` query
 * parameter, after trimming. The server rejects longer values (400,
 * fields.search); the UI uses it as the search input's maxLength.
 */
export const SEARCH_MAX_LENGTH = 200;
