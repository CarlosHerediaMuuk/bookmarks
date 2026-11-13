import type { Bookmark } from "../../contracts/types";

// Case-insensitive for ASCII letters only, like the server's tag filter and search (bookmark-tags D18, search D2).
// Non-ASCII letters are left as they are, so `É` and `é` (and `é` and `e`) stay different.
export const foldAscii = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * Whether `bookmark` matches the search `query` under the server's rules (contract v0.5.0, GET
 * /bookmarks `search`): trimmed, blank means no search; split on runs of whitespace into terms; every
 * term must be a substring of the title, OR of the full url, OR of at least one single tag (never
 * across fields or across two tags); ASCII-only case folding; every character is literal.
 *
 * Used ONLY to decide whether a newly created bookmark keeps the active search (search D22, D26), applied to
 * the bookmark the server returned. Never use it to filter the list: search runs on the server (search D6).
 */
export function matchesSearch(bookmark: Pick<Bookmark, "title" | "url" | "tags">, query: string): boolean {
  const trimmed = query.trim();
  if (trimmed === "") return true;
  const title = foldAscii(bookmark.title);
  const url = foldAscii(bookmark.url);
  const tags = bookmark.tags.map(foldAscii);
  // `includes`, never a RegExp built from the query, so `c++`, `.*`, `%` and `_` are literal (search D4).
  return trimmed.split(/\s+/).every((term) => {
    const folded = foldAscii(term);
    return title.includes(folded) || url.includes(folded) || tags.some((tag) => tag.includes(folded));
  });
}
