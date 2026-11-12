import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  FAVORITE_FILTER_VALUE,
  TAG_SEPARATOR,
  type Bookmark,
  type BookmarkUpdate,
  type ListBookmarksQuery,
  type NewBookmark,
  type ValidationError,
} from "../../contracts/types";

type FieldErrors = ValidationError["error"]["fields"];

// Splitting is the only client-side processing (D20); the server trims again, dedupes and validates.
const parseTags = (value: string) =>
  value
    .split(TAG_SEPARATOR)
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");

// Matches the server's filter: case-insensitive for ASCII letters only (D18).
const foldAscii = (tag: string) => tag.replace(/[A-Z]/g, (c) => c.toLowerCase());
const sameTag = (a: string, b: string) => foldAscii(a) === foldAscii(b);

type ListFilters = { tag: string | null; favoritesOnly: boolean };

// Builds the exact URLs `/bookmarks`, `?tag=…`, `?favorite=true` and `?tag=…&favorite=true`. The tag
// uses encodeURIComponent, not URLSearchParams, which would encode a space as `+`.
function listUrl({ tag, favoritesOnly }: ListFilters) {
  const query: ListBookmarksQuery = {
    tag: tag ?? undefined,
    favorite: favoritesOnly ? FAVORITE_FILTER_VALUE : undefined,
  };
  const params: string[] = [];
  if (query.tag !== undefined) params.push(`tag=${encodeURIComponent(query.tag)}`);
  if (query.favorite) params.push(`favorite=${query.favorite}`);
  return params.length === 0 ? "/bookmarks" : `/bookmarks?${params.join("&")}`;
}

export function Bookmarks() {
  const [bookmarks, setBookmarks] = useState<Bookmark[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // A set, not a single id: each star is disabled only while its own request is in flight (AC19).
  const [favoritingIds, setFavoritingIds] = useState<ReadonlySet<number>>(new Set());
  const [favoriteError, setFavoriteError] = useState<string | null>(null);
  // Component state only, so a reload always starts unfiltered (D9, AC43).
  const [activeTag, setActiveTag] = useState<string | null>(null);
  // Also component state only, so a reload always shows the full list (D9, AC33).
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  // Read after an await (in handleSubmit, and after the star's PATCH in handleFavorite,
  // applyFavoriteResult and removeStarredRow), where the closure's state may be stale.
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;
  const activeTagRef = useRef(activeTag);
  activeTagRef.current = activeTag;
  const favoritesOnlyRef = useRef(favoritesOnly);
  favoritesOnlyRef.current = favoritesOnly;

  // Only the latest list request may update the list; earlier responses are dropped as stale.
  const latestRequest = useRef(0);
  const loadList = useCallback((filters: ListFilters) => {
    const request = ++latestRequest.current;
    setBookmarks(null);
    setLoadError(null);
    fetch(listUrl(filters))
      .then((res) => {
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        return res.json() as Promise<Bookmark[]>;
      })
      .then((list) => {
        if (request === latestRequest.current) setBookmarks(list);
      })
      .catch((err: Error) => {
        if (request === latestRequest.current) setLoadError(err.message);
      });
  }, []);

  useEffect(() => {
    loadList({ tag: null, favoritesOnly: false });
    return () => {
      latestRequest.current++;
    };
  }, [loadList]);

  // Sets both filters and loads the matching list. The ref is read (not the closure) because
  // handleSubmit calls this after an await.
  function filterBy(tag: string | null, favorites = favoritesOnlyRef.current) {
    setActiveTag(tag);
    setFavoritesOnly(favorites);
    loadList({ tag, favoritesOnly: favorites });
  }

  // D5: changes only the favorites view; the tag filter stays. The button is not unmounted, so focus
  // stays on it.
  function toggleFavoritesOnly() {
    filterBy(activeTagRef.current, !favoritesOnlyRef.current);
  }

  // A tag click or "Clear filter" (D5: clears only the tag) unmounts the focused button, so move focus
  // to something that is rendered after the change: "Clear filter" (shown whenever a filter is set) or
  // the "Saved" heading.
  const clearFilterRef = useRef<HTMLButtonElement>(null);
  const savedHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<"clear" | "heading" | null>(null);
  useEffect(() => {
    if (pendingFocus.current === null) return;
    (pendingFocus.current === "clear" ? clearFilterRef : savedHeadingRef).current?.focus();
    pendingFocus.current = null;
  });

  function filterByAndFocus(tag: string | null) {
    pendingFocus.current = tag === null ? "heading" : "clear";
    filterBy(tag);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setFieldErrors({});
    setSubmitError(null);
    try {
      const res = await fetch("/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, title, tags: parseTags(tags) } satisfies NewBookmark),
      });
      if (res.status === 400) {
        const body = (await res.json()) as ValidationError;
        setFieldErrors(body.error.fields);
        if (Object.keys(body.error.fields).length === 0) setSubmitError(body.error.message);
        return;
      }
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const created = (await res.json()) as Bookmark;
      const filter = activeTagRef.current;
      if (favoritesOnlyRef.current) {
        // D11: a new bookmark is never a favorite, so the favorites view turns off. The shown list holds
        // only favorites, so always refetch rather than prepend; the tag rule (AC41, AC42) still applies.
        // A "Favorites only" click made while the create was pending is intentionally undone here.
        const keepTag = filter !== null && created.tags.some((tag) => sameTag(tag, filter));
        filterBy(keepTag ? filter : null, false);
      } else if (filter === null && bookmarksRef.current === null) {
        loadList({ tag: null, favoritesOnly: false }); // Full list still loading or failed: refetch rather than show only the new one.
      } else if (filter === null) {
        setBookmarks((current) => current && [created, ...current.filter((b) => b.id !== created.id)]);
      } else if (!created.tags.some((tag) => sameTag(tag, filter))) {
        filterBy(null); // AC42: the new bookmark isn't in this filter, so show everything.
      } else if (bookmarksRef.current === null) {
        loadList({ tag: filter, favoritesOnly: false }); // Filtered list still loading or failed: refetch rather than show only the new one.
      } else {
        setBookmarks((current) => current && [created, ...current.filter((b) => b.id !== created.id)]); // AC41
      }
      setUrl("");
      setTitle("");
      setTags("");
    } catch (err) {
      setSubmitError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(bookmark: Bookmark) {
    if (!window.confirm(`Delete "${bookmark.title}"?`)) return;
    setDeletingId(bookmark.id);
    setDeleteError(null);
    try {
      const res = await fetch(`/bookmarks/${bookmark.id}`, { method: "DELETE" });
      // 404 means it is already gone, so drop it from the list either way.
      if (!res.ok && res.status !== 404) throw new Error(`Request failed (${res.status})`);
      // A null list is still loading (or failed); leave it so the loading text or error stays.
      setBookmarks((current) => current && current.filter((b) => b.id !== bookmark.id));
    } catch (err) {
      setDeleteError((err as Error).message);
    } finally {
      setDeletingId(null);
    }
  }

  // Drops a bookmark from the shown list after a star request (404, or an unmark in the favorites view).
  // If focus is still in that row (or was already lost to <body>, e.g. when the browser blurs the
  // disabled star), it would go with the row, so move it to the "Saved" heading. Focus the user moved
  // elsewhere is left alone, and nothing moves when the list is null (loading or failed), because no
  // row is removed then.
  function removeStarredRow(id: number, row: Element | null) {
    const active = document.activeElement;
    const focusInRow = active === null || active === document.body || (row?.contains(active) ?? false);
    if (focusInRow && bookmarksRef.current?.some((b) => b.id === id)) pendingFocus.current = "heading";
    setBookmarks((current) => current && current.filter((b) => b.id !== id));
  }

  // The one place a successful PATCH changes the shown list. Replaces the bookmark in place, so its
  // position and the count stay the same (AC17, AC18), except in the "Favorites only" view, where an
  // unmarked bookmark is removed; the view stays on, and the favorites empty state shows when it was
  // the last one (D10, AC31).
  // Accepted race: the result is applied by id to whatever list is shown when it resolves, so a mark
  // that resolves after "Favorites only" was turned on can be missing from that view until the next
  // load. No refetch for this.
  function applyFavoriteResult(updated: Bookmark, row: Element | null) {
    if (favoritesOnlyRef.current && !updated.favorite) {
      removeStarredRow(updated.id, row);
      return;
    }
    // A null list is still loading (or failed); leave it so the loading text or error stays. A 200 that
    // arrives during a reload is dropped; the reload shows the server's state, and the next click sends
    // the absolute value again (D3).
    setBookmarks((current) => current && current.map((b) => (b.id === updated.id ? updated : b)));
  }

  async function handleFavorite(bookmark: Bookmark, button: HTMLButtonElement) {
    const id = bookmark.id;
    const row = button.closest("li");
    setFavoritingIds((current) => new Set(current).add(id));
    setFavoriteError(null);
    try {
      // Sets the opposite of what is shown; it does not ask the server to toggle (D3).
      const res = await fetch(`/bookmarks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ favorite: !bookmark.favorite } satisfies BookmarkUpdate),
      });
      if (res.status === 404) {
        // The bookmark is gone (D8): drop it like handleDelete does.
        removeStarredRow(id, row);
        return;
      }
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      // No optimistic update (D7): the star changes only from the server's answer.
      applyFavoriteResult((await res.json()) as Bookmark, row);
    } catch (err) {
      setFavoriteError((err as Error).message);
    } finally {
      setFavoritingIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }

  return (
    <section className="bookmarks">
      <form className="card add-form" onSubmit={handleSubmit} noValidate>
        <h2 className="card-title">Add a bookmark</h2>
        <div className="fields">
          <div className="field">
            <label htmlFor="bookmark-url">URL</label>
            <input
              id="bookmark-url"
              type="url"
              placeholder="https://example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-invalid={fieldErrors.url ? true : undefined}
              aria-describedby={fieldErrors.url ? "bookmark-url-error" : undefined}
            />
            {fieldErrors.url && (
              <p id="bookmark-url-error" className="field-error">
                {fieldErrors.url}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="bookmark-title">Title</label>
            <input
              id="bookmark-title"
              placeholder="A name to remember it by"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-invalid={fieldErrors.title ? true : undefined}
              aria-describedby={fieldErrors.title ? "bookmark-title-error" : undefined}
            />
            {fieldErrors.title && (
              <p id="bookmark-title-error" className="field-error">
                {fieldErrors.title}
              </p>
            )}
          </div>
          <div className="field field-wide">
            <label htmlFor="bookmark-tags">Tags</label>
            <input
              id="bookmark-tags"
              placeholder="work, reading"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              aria-invalid={fieldErrors.tags ? true : undefined}
              aria-describedby={fieldErrors.tags ? "bookmark-tags-error bookmark-tags-hint" : "bookmark-tags-hint"}
            />
            <p id="bookmark-tags-hint" className="field-hint">
              Separate tags with commas
            </p>
            {fieldErrors.tags && (
              <p id="bookmark-tags-error" className="field-error">
                {fieldErrors.tags}
              </p>
            )}
          </div>
        </div>
        <div className="form-actions">
          <button className="button-primary" type="submit" disabled={submitting}>
            Save bookmark
          </button>
          {submitError && (
            <p className="banner banner-error" role="alert">
              Error: {submitError}
            </p>
          )}
        </div>
      </form>

      <div className="card list-card">
        <div className="list-header">
          <h2 className="card-title" ref={savedHeadingRef} tabIndex={-1}>
            Saved
          </h2>
          {bookmarks && bookmarks.length > 0 && <span className="count">{bookmarks.length}</span>}
          {/* Always rendered (loading, error, empty) so the view can always be turned off (D13). */}
          <button
            className="button-toggle"
            type="button"
            aria-pressed={favoritesOnly ? "true" : "false"}
            onClick={toggleFavoritesOnly}
          >
            Favorites only
          </button>
        </div>
        {/* The status region is always mounted (empty when unfiltered) so screen readers announce the
            "Tag: <tag>" text when it appears or changes; "Clear filter" stays outside it. */}
        <div className={activeTag !== null ? "filter-indicator" : undefined}>
          <span role="status">
            {activeTag !== null && (
              <>
                Tag: <strong>{activeTag}</strong>
              </>
            )}
          </span>
          {activeTag !== null && (
            <button className="button-link" type="button" ref={clearFilterRef} onClick={() => filterByAndFocus(null)}>
              Clear filter
            </button>
          )}
        </div>
        {loadError && (
          <p className="banner banner-error" role="alert">
            Could not load bookmarks: {loadError}
          </p>
        )}
        {deleteError && (
          <p className="banner banner-error" role="alert">
            Could not delete bookmark: {deleteError}
          </p>
        )}
        {favoriteError && (
          <p className="banner banner-error" role="alert">
            Could not update favorite: {favoriteError}
          </p>
        )}
        {!loadError && !bookmarks && <p className="muted">Loading bookmarks…</p>}
        {bookmarks && bookmarks.length === 0 && favoritesOnly && activeTag === null && (
          <div className="empty">
            <p>No favorite bookmarks yet.</p>
            <p className="muted">Star a bookmark to see it here.</p>
          </div>
        )}
        {bookmarks && bookmarks.length === 0 && favoritesOnly && activeTag !== null && (
          <div className="empty">
            <p>No favorite bookmarks tagged “{activeTag}”.</p>
          </div>
        )}
        {bookmarks && bookmarks.length === 0 && !favoritesOnly && activeTag !== null && (
          <div className="empty">
            <p>No bookmarks tagged “{activeTag}”.</p>
          </div>
        )}
        {bookmarks && bookmarks.length === 0 && !favoritesOnly && activeTag === null && (
          <div className="empty">
            <p>No bookmarks yet.</p>
            <p className="muted">Save your first link above.</p>
          </div>
        )}
        {bookmarks && bookmarks.length > 0 && (
          <ul className="bookmark-list" aria-label="Saved bookmarks">
            {bookmarks.map((b) => (
              <li className="bookmark" key={b.id}>
                <span className="avatar" aria-hidden="true">
                  {[...b.title][0]?.toUpperCase()}
                </span>
                <div className="bookmark-text">
                  <a className="bookmark-title" href={b.url} target="_blank" rel="noreferrer">
                    {b.title}
                  </a>
                  <span className="bookmark-host">{hostOf(b.url)}</span>
                  {b.tags.length > 0 && (
                    <ul className="bookmark-tags" aria-label={`Tags for ${b.title}`}>
                      {b.tags.map((tag, i) => (
                        <li key={`${i}-${tag}`}>
                          <button
                            className={activeTag !== null && sameTag(tag, activeTag) ? "tag tag-active" : "tag"}
                            type="button"
                            aria-label={`Filter by tag ${tag}`}
                            aria-current={activeTag !== null && sameTag(tag, activeTag) ? "true" : undefined}
                            title={tag}
                            onClick={() => filterByAndFocus(tag)}
                          >
                            {tag}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <button
                  className={b.favorite ? "button-icon button-star button-star-on" : "button-icon button-star"}
                  type="button"
                  onClick={(e) => handleFavorite(b, e.currentTarget)}
                  disabled={favoritingIds.has(b.id)}
                  aria-label={`Favorite ${b.title}`}
                  aria-pressed={b.favorite ? "true" : "false"}
                  title={b.favorite ? "Remove from favorites" : "Add to favorites"}
                >
                  <StarIcon filled={b.favorite} />
                </button>
                <button
                  className="button-icon"
                  type="button"
                  onClick={() => handleDelete(b)}
                  disabled={deletingId === b.id}
                  aria-label={`Delete ${b.title}`}
                  title="Delete"
                >
                  <TrashIcon />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function TrashIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
    </svg>
  );
}
