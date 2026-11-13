import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, vi } from "vitest";
import { SEARCH_MAX_LENGTH, type Bookmark } from "../../contracts/types";
import { Bookmarks } from "./Bookmarks";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const response = (status: number, body: unknown) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

const bookmark = (id: number, title: string, tags: string[] = [], extra: Partial<Bookmark> = {}): Bookmark => ({
  id,
  url: `https://example.com/${id}`,
  title,
  createdAt: "2026-01-01T00:00:00.000Z",
  tags,
  favorite: false,
  ...extra,
});

function fillAndSubmit(url: string, title: string, tags?: string) {
  fireEvent.change(screen.getByLabelText("URL"), { target: { value: url } });
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: title } });
  if (tags !== undefined) fireEvent.change(screen.getByLabelText("Tags"), { target: { value: tags } });
  fireEvent.click(screen.getByRole("button", { name: "Save bookmark" }));
}

const postedBody = (fetchMock: ReturnType<typeof vi.fn>) => {
  const call = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
  return JSON.parse((call![1] as RequestInit).body as string);
};

const shownTags = (title: string) => {
  const item = screen.getByRole("link", { name: title }).closest("li")!;
  const list = within(item).queryByRole("list", { name: `Tags for ${title}` });
  return list ? within(list).getAllByRole("listitem").map((li) => li.textContent) : [];
};

it("lists bookmarks in the order the server returns them", async () => {
  vi.stubGlobal("fetch", vi.fn(() => response(200, [bookmark(2, "Newer"), bookmark(1, "Older")])));

  render(<Bookmarks />);

  const list = await screen.findByRole("list", { name: "Saved bookmarks" });
  const links = within(list).getAllByRole("link");
  expect(links.map((a) => a.textContent)).toEqual(["Newer", "Older"]);
  expect(links[0]).toHaveAttribute("href", "https://example.com/2");
});

it("shows an empty state", async () => {
  vi.stubGlobal("fetch", vi.fn(() => response(200, [])));
  render(<Bookmarks />);
  expect(await screen.findByText("No bookmarks yet.")).toBeInTheDocument();
});

it("shows an error when the list fails to load", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("Network down"))));
  render(<Bookmarks />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");
});

it("posts a new bookmark, puts it at the top and clears the form", async () => {
  const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
    init?.method === "POST" ? response(201, bookmark(2, "Fresh")) : response(200, [bookmark(1, "Old")]),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(<Bookmarks />);
  await screen.findByText("Old");

  fillAndSubmit("https://example.com/2", "Fresh");

  await screen.findByText("Fresh");
  const links = within(screen.getByRole("list")).getAllByRole("link");
  expect(links.map((a) => a.textContent)).toEqual(["Fresh", "Old"]);
  expect(fetchMock).toHaveBeenCalledWith("/bookmarks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://example.com/2", title: "Fresh", tags: [] }),
  });
  expect(screen.getByLabelText("URL")).toHaveValue("");
  expect(screen.getByLabelText("Title")).toHaveValue("");
});

it("shows field errors from a 400 response and keeps the input", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? response(400, {
            error: {
              message: "Validation failed",
              fields: { url: "URL must be a valid http:// or https:// address", title: "Title is required" },
            },
          })
        : response(200, []),
    ),
  );
  render(<Bookmarks />);
  await screen.findByText("No bookmarks yet.");

  fillAndSubmit("nope", "");

  expect(await screen.findByText("URL must be a valid http:// or https:// address")).toBeInTheDocument();
  expect(screen.getByText("Title is required")).toBeInTheDocument();
  expect(screen.getByLabelText("URL")).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByLabelText("URL")).toHaveValue("nope");
  expect(screen.getByText("No bookmarks yet.")).toBeInTheDocument();
});

it("shows a general error when saving fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init?: RequestInit) => (init?.method === "POST" ? response(500, {}) : response(200, []))),
  );
  render(<Bookmarks />);
  await screen.findByText("No bookmarks yet.");

  fillAndSubmit("https://example.com", "x");

  expect(await screen.findByRole("alert")).toHaveTextContent("Error: Request failed (500)");
});

describe("deleting", () => {
  const listThen = (deleteStatus: number) =>
    vi.fn((_url: string, init?: RequestInit) =>
      init?.method === "DELETE"
        ? response(deleteStatus, deleteStatus === 204 ? undefined : { error: { message: "x", fields: {} } })
        : response(200, [bookmark(2, "Drop"), bookmark(1, "Keep")]),
    );

  it("asks for confirmation, deletes and removes the bookmark", async () => {
    const fetchMock = listThen(204);
    vi.stubGlobal("fetch", fetchMock);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<Bookmarks />);

    fireEvent.click(await screen.findByRole("button", { name: "Delete Drop" }));

    expect(confirm).toHaveBeenCalledWith('Delete "Drop"?');
    await waitFor(() => expect(screen.queryByText("Drop")).not.toBeInTheDocument());
    expect(screen.getByText("Keep")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/bookmarks/2", { method: "DELETE" });
  });

  it("does nothing when the confirmation is cancelled", async () => {
    const fetchMock = listThen(204);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<Bookmarks />);

    fireEvent.click(await screen.findByRole("button", { name: "Delete Drop" }));

    expect(screen.getByText("Drop")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("removes the bookmark when the server says it is already gone", async () => {
    vi.stubGlobal("fetch", listThen(404));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<Bookmarks />);

    fireEvent.click(await screen.findByRole("button", { name: "Delete Drop" }));

    await waitFor(() => expect(screen.queryByText("Drop")).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the bookmark and shows an error when deleting fails", async () => {
    vi.stubGlobal("fetch", listThen(500));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<Bookmarks />);

    fireEvent.click(await screen.findByRole("button", { name: "Delete Drop" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not delete bookmark: Request failed (500)");
    expect(screen.getByText("Drop")).toBeInTheDocument();
  });
});

describe("tags input", () => {
  // Echoes the posted tags back, like the server does for already-normalized input.
  const echoServer = (list: Bookmark[] = []) =>
    vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return response(200, list);
      const body = JSON.parse(init.body as string);
      return response(201, { ...bookmark(99, body.title, body.tags), url: body.url });
    });

  it("AC22: has a Tags input with a comma hint next to URL and Title", async () => {
    vi.stubGlobal("fetch", vi.fn(() => response(200, [])));
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");

    const input = screen.getByLabelText("Tags");
    const hint = screen.getByText("Separate tags with commas");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
    expect(hint).toBeVisible();
    expect(input.closest(".fields")).not.toBeNull();
    expect(input.closest(".fields")).toBe(screen.getByLabelText("URL").closest(".fields"));
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("AC23: sends the tags, shows them on the new bookmark and clears all inputs", async () => {
    const fetchMock = echoServer([bookmark(1, "Old")]);
    vi.stubGlobal("fetch", fetchMock);
    render(<Bookmarks />);
    await screen.findByText("Old");

    fillAndSubmit("https://example.com/new", "Fresh", "work, reading");

    await screen.findByText("Fresh");
    expect(postedBody(fetchMock).tags).toEqual(["work", "reading"]);
    const links = within(screen.getByRole("list", { name: "Saved bookmarks" })).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Fresh", "Old"]);
    expect(shownTags("Fresh")).toEqual(["work", "reading"]);
    expect(screen.getByLabelText("URL")).toHaveValue("");
    expect(screen.getByLabelText("Title")).toHaveValue("");
    expect(screen.getByLabelText("Tags")).toHaveValue("");
  });

  it("AC24: drops empty pieces and trims each tag", async () => {
    const fetchMock = echoServer();
    vi.stubGlobal("fetch", fetchMock);
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");

    fillAndSubmit("https://example.com/new", "Fresh", "work,, reading ,");

    await screen.findByText("Fresh");
    expect(postedBody(fetchMock).tags).toEqual(["work", "reading"]);
    expect(shownTags("Fresh")).toEqual(["work", "reading"]);
  });

  it("does not dedupe or otherwise validate tags itself (D20)", async () => {
    const fetchMock = echoServer();
    vi.stubGlobal("fetch", fetchMock);
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");

    fillAndSubmit("https://example.com/new", "Fresh", "Work, work, " + "a".repeat(31));

    await screen.findByText("Fresh");
    expect(postedBody(fetchMock).tags).toEqual(["Work", "work", "a".repeat(31)]);
  });

  it("AC25: sends an empty list and shows no tags when Tags is empty", async () => {
    const fetchMock = echoServer();
    vi.stubGlobal("fetch", fetchMock);
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");

    fillAndSubmit("https://example.com/new", "Fresh", " , ");

    await screen.findByText("Fresh");
    expect(postedBody(fetchMock).tags).toEqual([]);
    expect(shownTags("Fresh")).toEqual([]);
  });

  it("shows the tags the server returns, not what was typed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST" ? response(201, bookmark(2, "Fresh", ["Work"])) : response(200, []),
      ),
    );
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");

    fillAndSubmit("https://example.com/2", "Fresh", "Work, work");

    await screen.findByText("Fresh");
    expect(shownTags("Fresh")).toEqual(["Work"]);
  });

  it("AC26: shows fields.tags under the input and keeps every value", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? response(400, { error: { message: "Validation failed", fields: { tags: "Tags can't contain commas" } } })
          : response(200, []),
      ),
    );
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");

    fillAndSubmit("https://example.com", "Title", "a, b");

    const message = await screen.findByText("Tags can't contain commas");
    const input = screen.getByLabelText("Tags");
    expect(message).toHaveAttribute("id", "bookmark-tags-error");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain("bookmark-tags-error");
    expect(input).toHaveAccessibleDescription(expect.stringContaining("Tags can't contain commas"));
    expect(screen.getByLabelText("URL")).toHaveValue("https://example.com");
    expect(screen.getByLabelText("Title")).toHaveValue("Title");
    expect(input).toHaveValue("a, b");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("clears the tags error after a successful save", async () => {
    let attempt = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        if (init?.method !== "POST") return response(200, []);
        attempt += 1;
        return attempt === 1
          ? response(400, { error: { message: "Validation failed", fields: { tags: "Tags can't contain commas" } } })
          : response(201, bookmark(2, "Title", ["work"]));
      }),
    );
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");

    fillAndSubmit("https://example.com", "Title", "a, b");
    await screen.findByText("Tags can't contain commas");
    fillAndSubmit("https://example.com", "Title", "work");

    await screen.findByRole("link", { name: "Title" });
    const input = screen.getByLabelText("Tags");
    expect(screen.queryByText("Tags can't contain commas")).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).toHaveAttribute("aria-describedby", "bookmark-tags-hint");
  });

  it("AC27: disables Save bookmark while the request is in flight", async () => {
    let resolvePost!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST" ? new Promise((resolve) => (resolvePost = resolve)) : response(200, []),
      ),
    );
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");
    const button = screen.getByRole("button", { name: "Save bookmark" });

    fillAndSubmit("https://example.com", "Title", "work");

    await waitFor(() => expect(button).toBeDisabled());
    resolvePost(await response(201, bookmark(2, "Title", ["work"])));
    await waitFor(() => expect(button).toBeEnabled());
  });

  it.each([
    ["a non-400 error", () => response(500, {}), "Error: Request failed (500)"],
    ["a network failure", () => Promise.reject(new Error("Network down")), "Error: Network down"],
  ])("AC28: shows the alert banner and keeps every value on %s", async (_label, post, text) => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => (init?.method === "POST" ? post() : response(200, []))),
    );
    render(<Bookmarks />);
    await screen.findByText("No bookmarks yet.");

    fillAndSubmit("https://example.com", "Title", "work, reading");

    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(screen.getByLabelText("URL")).toHaveValue("https://example.com");
    expect(screen.getByLabelText("Title")).toHaveValue("Title");
    expect(screen.getByLabelText("Tags")).toHaveValue("work, reading");
  });
});

describe("tag filter", () => {
  // AC16 fixture: A (work, oldest), B (home), C (Work, home, newest).
  const A = bookmark(1, "A", ["work"]);
  const B = bookmark(2, "B", ["home"]);
  const C = bookmark(3, "C", ["Work", "home"]);
  const lists: Record<string, Bookmark[]> = {
    "/bookmarks": [C, B, A],
    "/bookmarks?tag=work": [C, A],
    "/bookmarks?tag=Work": [C, A],
    "/bookmarks?tag=home": [C, B],
  };

  type Reply = () => Promise<unknown>;
  // GET replies come from `get` (per URL) or the fixture lists; POST and DELETE from their handlers.
  function server({ get = {}, post, del }: { get?: Record<string, Reply>; post?: Reply; del?: Reply } = {}) {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return post!();
      if (init?.method === "DELETE") return del!();
      if (get[url]) return get[url]();
      if (lists[url]) return response(200, lists[url]);
      throw new Error(`Unexpected GET ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const getUrls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([, init]) => !(init as RequestInit | undefined)?.method).map(([url]) => url);

  function deferred() {
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  const titles = () =>
    within(screen.getByRole("list", { name: "Saved bookmarks" }))
      .getAllByRole("link")
      .map((a) => a.textContent);
  const tagButton = (title: string, tag: string) =>
    within(screen.getByRole("link", { name: title }).closest("li")!).getByRole("button", {
      name: `Filter by tag ${tag}`,
    });
  const indicator = () => screen.queryByText(/^Tag:/)?.parentElement ?? null;
  const count = () => document.querySelector(".count")?.textContent;

  async function renderAndFilter(title: string, tag: string) {
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "A" });
    fireEvent.click(tagButton(title, tag));
  }

  it("AC29: shows each bookmark's tags in order as filter buttons, none for untagged ones", async () => {
    server({ get: { "/bookmarks": () => response(200, [C, bookmark(4, "Plain")]) } });
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "C" });

    const buttons = within(screen.getByRole("list", { name: "Tags for C" })).getAllByRole("button");
    expect(buttons.map((b) => [b.textContent, b.getAttribute("aria-label")])).toEqual([
      ["Work", "Filter by tag Work"],
      ["home", "Filter by tag home"],
    ]);
    buttons.forEach((b) => expect(b).toHaveAttribute("type", "button"));
    const plain = screen.getByRole("link", { name: "Plain" }).closest("li")!;
    expect(within(plain).queryAllByRole("button", { name: /^Filter by tag/ })).toEqual([]);
  });

  it("AC30: shows only the loading text before the first list arrives", async () => {
    server({ get: { "/bookmarks": () => new Promise(() => {}) } });
    render(<Bookmarks />);

    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /^Filter by tag/ })).toEqual([]);
    expect(indicator()).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filter" })).not.toBeInTheDocument();
  });

  it("AC31: shows no filter indicator when the first load fails", async () => {
    server({ get: { "/bookmarks": () => Promise.reject(new Error("Network down")) } });
    render(<Bookmarks />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");
    expect(indicator()).toBeNull();
  });

  it("AC32: shows no filter indicator in the unfiltered empty state", async () => {
    server({ get: { "/bookmarks": () => response(200, []) } });
    render(<Bookmarks />);

    expect(await screen.findByText("No bookmarks yet.")).toBeInTheDocument();
    expect(indicator()).toBeNull();
  });

  it("AC33: shows no tag buttons or indicator when no bookmark has tags", async () => {
    server({ get: { "/bookmarks": () => response(200, [bookmark(2, "Two"), bookmark(1, "One")]) } });
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "Two" });

    expect(titles()).toEqual(["Two", "One"]);
    expect(screen.queryAllByRole("button", { name: /^Filter by tag/ })).toEqual([]);
    expect(indicator()).toBeNull();
  });

  it("announces the filter through a status region that is mounted empty before any filter is set", async () => {
    server();
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "A" });

    const status = screen.getByRole("status", { name: "Tag filter" });
    expect(status).toBeEmptyDOMElement();

    fireEvent.click(tagButton("A", "work"));

    expect(screen.getByRole("status", { name: "Tag filter" })).toBe(status);
    expect(status).toHaveTextContent("Tag: work");
    expect(status).not.toHaveTextContent("Clear filter");
    expect(within(status).queryByRole("button")).toBeNull();
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));

    fireEvent.click(tagButton("C", "home"));
    expect(status).toHaveTextContent(/^Tag: home$/);

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByRole("status", { name: "Tag filter" })).toBe(status);
    expect(status).toBeEmptyDOMElement();
    await waitFor(() => expect(titles()).toEqual(["C", "B", "A"]));
  });

  it("AC34, AC35: clicking a tag requests the filtered list and shows the indicator and count", async () => {
    const fetchMock = server();
    await renderAndFilter("A", "work");

    await waitFor(() => expect(titles()).toEqual(["C", "A"]));
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work"]);
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(screen.getByRole("button", { name: "Clear filter" })).toBeInTheDocument();
    expect(count()).toBe("2");
  });

  it("D14: the indicator shows the spelling that was clicked", async () => {
    const fetchMock = server();
    await renderAndFilter("C", "Work");

    await waitFor(() => expect(titles()).toEqual(["C", "A"]));
    expect(getUrls(fetchMock)).toContain("/bookmarks?tag=Work");
    expect(indicator()).toHaveTextContent("Tag: Work");
  });

  it("percent-encodes the tag in the request", async () => {
    const special = bookmark(5, "Cpp", ["#c++", "a&b c"]);
    const fetchMock = server({
      get: {
        "/bookmarks": () => response(200, [special, A]),
        "/bookmarks?tag=%23c%2B%2B": () => response(200, [special]),
        "/bookmarks?tag=a%26b%20c": () => response(200, [special]),
      },
    });
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "Cpp" });

    fireEvent.click(tagButton("Cpp", "#c++"));
    await waitFor(() => expect(titles()).toEqual(["Cpp"]));
    fireEvent.click(tagButton("Cpp", "a&b c"));
    await waitFor(() => expect(indicator()).toHaveTextContent("Tag: a&b c"));

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=%23c%2B%2B", "/bookmarks?tag=a%26b%20c"]);
  });

  it("AC36: shows the loading text and keeps the indicator while the filtered list loads", async () => {
    server({ get: { "/bookmarks?tag=work": () => new Promise(() => {}) } });
    await renderAndFilter("A", "work");

    expect(await screen.findByText("Loading bookmarks…")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Saved bookmarks" })).not.toBeInTheDocument();
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(count()).toBeUndefined();
  });

  it("AC37: on a failed filtered load, keeps the indicator, and Clear filter recovers the full list", async () => {
    const full = deferred();
    let fullCalls = 0;
    const fetchMock = server({
      get: {
        "/bookmarks": () => (++fullCalls === 1 ? response(200, lists["/bookmarks"]) : full.promise),
        "/bookmarks?tag=work": () => Promise.reject(new Error("Network down")),
      },
    });
    await renderAndFilter("A", "work");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");
    expect(indicator()).toHaveTextContent("Tag: work");

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    full.resolve(await response(200, lists["/bookmarks"]));
    await waitFor(() => expect(titles()).toEqual(["C", "B", "A"]));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(indicator()).toBeNull();
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks"]);
  });

  it("AC38: Clear filter requests the full list and removes the indicator", async () => {
    const fetchMock = server();
    await renderAndFilter("A", "work");
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));

    await waitFor(() => expect(titles()).toEqual(["C", "B", "A"]));
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks"]);
    expect(indicator()).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filter" })).not.toBeInTheDocument();
    expect(count()).toBe("3");
  });

  it("AC39: clicking another tag while filtered switches the filter", async () => {
    const fetchMock = server();
    await renderAndFilter("A", "work");
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));

    fireEvent.click(tagButton("C", "home"));

    await waitFor(() => expect(titles()).toEqual(["C", "B"]));
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks?tag=home"]);
    expect(indicator()).toHaveTextContent("Tag: home");
  });

  it("ignores a stale response that arrives after a newer one", async () => {
    // work stays pending; the user clears and picks home, then the old work reply lands.
    const work = deferred();
    server({ get: { "/bookmarks?tag=work": () => work.promise } });
    await renderAndFilter("A", "work");
    await screen.findByText("Loading bookmarks…");
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    await waitFor(() => expect(titles()).toEqual(["C", "B", "A"]));
    fireEvent.click(tagButton("B", "home"));
    await waitFor(() => expect(titles()).toEqual(["C", "B"]));

    work.resolve(await response(200, lists["/bookmarks?tag=work"]));
    await new Promise((r) => setTimeout(r, 0));

    expect(titles()).toEqual(["C", "B"]);
    expect(indicator()).toHaveTextContent("Tag: home");
  });

  it("AC40: deleting the last match keeps the filter and shows the filtered empty state", async () => {
    server({
      get: { "/bookmarks?tag=work": () => response(200, [A]) },
      del: () => response(204, undefined),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderAndFilter("A", "work");
    await waitFor(() => expect(titles()).toEqual(["A"]));
    const deleteButton = screen.getByRole("button", { name: "Delete A" });
    deleteButton.focus();

    fireEvent.click(deleteButton);

    expect(await screen.findByText("No bookmarks tagged “work”.")).toBeInTheDocument();
    expect(screen.queryByText("No bookmarks yet.")).not.toBeInTheDocument();
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(screen.getAllByRole("button", { name: "Clear filter" })).toHaveLength(1);
    // A delete never moves focus to the heading or Clear filter.
    expect(screen.getByRole("heading", { name: "Saved" })).not.toHaveFocus();
    expect(screen.getByRole("button", { name: "Clear filter" })).not.toHaveFocus();
  });

  it("AC41: a new bookmark with the filter tag (any case) goes to the top and the filter stays", async () => {
    const fresh = bookmark(9, "Fresh", ["Work", "news"]);
    const fetchMock = server({ post: () => response(201, fresh) });
    await renderAndFilter("A", "work");
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));

    fillAndSubmit("https://example.com/9", "Fresh", "Work, news");

    await waitFor(() => expect(titles()).toEqual(["Fresh", "C", "A"]));
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(count()).toBe("3");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work"]);
  });

  it("does not duplicate a new bookmark the filtered list already includes when the POST resolves late", async () => {
    const fresh = bookmark(9, "Fresh", ["work"]);
    const post = deferred();
    server({
      get: { "/bookmarks?tag=work": () => response(200, [fresh, C, A]) },
      post: () => post.promise,
    });
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "A" });

    fillAndSubmit("https://example.com/9", "Fresh", "work");
    fireEvent.click(tagButton("A", "work"));
    await waitFor(() => expect(titles()).toEqual(["Fresh", "C", "A"]));

    post.resolve(await response(201, fresh));

    await waitFor(() => expect(screen.getByLabelText("URL")).toHaveValue(""));
    expect(titles()).toEqual(["Fresh", "C", "A"]);
    expect(count()).toBe("3");
    expect(indicator()).toHaveTextContent("Tag: work");
  });

  it.each([
    ["a different tag", ["home"]],
    ["no tags", []],
  ])("AC42: a new bookmark with %s clears the filter and reloads the full list", async (_label, tags) => {
    const fresh = bookmark(9, "Fresh", tags);
    let fullCalls = 0;
    const fetchMock = server({
      get: { "/bookmarks": () => response(200, ++fullCalls === 1 ? [C, B, A] : [fresh, C, B, A]) },
      post: () => response(201, fresh),
    });
    await renderAndFilter("A", "work");
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));
    const save = screen.getByRole("button", { name: "Save bookmark" });
    save.focus();

    fillAndSubmit("https://example.com/9", "Fresh", tags.join(", "));

    await waitFor(() => expect(titles()).toEqual(["Fresh", "C", "B", "A"]));
    expect(indicator()).toBeNull();
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks"]);
    // The refetch is not a user filter action, so focus stays where it was.
    expect(screen.getByRole("heading", { name: "Saved" })).not.toHaveFocus();
    expect(screen.queryByRole("button", { name: "Clear filter" })).not.toBeInTheDocument();
    expect(save).toHaveFocus();
  });

  it("refetches the filtered list when a matching bookmark is created while it is still loading", async () => {
    const fresh = bookmark(9, "Fresh", ["work"]);
    const first = deferred();
    let workCalls = 0;
    const fetchMock = server({
      get: { "/bookmarks?tag=work": () => (++workCalls === 1 ? first.promise : response(200, [fresh, C, A])) },
      post: () => response(201, fresh),
    });
    await renderAndFilter("A", "work");
    await screen.findByText("Loading bookmarks…");

    fillAndSubmit("https://example.com/9", "Fresh", "work");

    await waitFor(() => expect(titles()).toEqual(["Fresh", "C", "A"]));
    first.resolve(await response(200, [C, A]));
    await new Promise((r) => setTimeout(r, 0));
    expect(titles()).toEqual(["Fresh", "C", "A"]);
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks?tag=work"]);
  });

  it("refetches the filtered list when a matching bookmark is created after it failed", async () => {
    const fresh = bookmark(9, "Fresh", ["work"]);
    let workCalls = 0;
    const fetchMock = server({
      get: {
        "/bookmarks?tag=work": () =>
          ++workCalls === 1 ? Promise.reject(new Error("Network down")) : response(200, [fresh, C, A]),
      },
      post: () => response(201, fresh),
    });
    await renderAndFilter("A", "work");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");

    fillAndSubmit("https://example.com/9", "Fresh", "work");

    await waitFor(() => expect(titles()).toEqual(["Fresh", "C", "A"]));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks?tag=work"]);
  });

  it("keeps the loading text when a delete resolves during a filtered load", async () => {
    const home = deferred();
    const del = deferred();
    server({ get: { "/bookmarks?tag=home": () => home.promise }, del: () => del.promise });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderAndFilter("A", "work");
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));

    fireEvent.click(screen.getByRole("button", { name: "Delete A" }));
    fireEvent.click(tagButton("C", "home"));
    await screen.findByText("Loading bookmarks…");
    const deleted = await response(204, undefined);
    await act(async () => del.resolve(deleted));

    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
    expect(screen.queryByText("No bookmarks tagged “home”.")).not.toBeInTheDocument();

    home.resolve(await response(200, [C, B]));
    await waitFor(() => expect(titles()).toEqual(["C", "B"]));
    expect(indicator()).toHaveTextContent("Tag: home");
  });

  it("refetches the full list when a bookmark is created while it loads after Clear filter", async () => {
    const fresh = bookmark(9, "Fresh", ["news"]);
    const stale = deferred();
    let fullCalls = 0;
    const fetchMock = server({
      get: {
        "/bookmarks": () => {
          fullCalls += 1;
          if (fullCalls === 1) return response(200, [C, B, A]);
          if (fullCalls === 2) return stale.promise;
          return response(200, [fresh, C, B, A]);
        },
      },
      post: () => response(201, fresh),
    });
    await renderAndFilter("A", "work");
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    await screen.findByText("Loading bookmarks…");

    fillAndSubmit("https://example.com/9", "Fresh", "news");

    await waitFor(() => expect(titles()).toEqual(["Fresh", "C", "B", "A"]));
    stale.resolve(await response(200, [C, B, A]));
    await new Promise((r) => setTimeout(r, 0));
    expect(titles()).toEqual(["Fresh", "C", "B", "A"]);
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks", "/bookmarks"]);
  });

  it("moves focus to Clear filter after a tag click and to the Saved heading after clearing", async () => {
    server({ get: { "/bookmarks?tag=work": () => new Promise(() => {}) } });
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "A" });
    const tag = tagButton("A", "work");
    tag.focus();

    fireEvent.click(tag);

    // Focus target is rendered even while the filtered list is still loading.
    await screen.findByText("Loading bookmarks…");
    expect(screen.getByRole("button", { name: "Clear filter" })).toHaveFocus();
    expect(screen.getByRole("status", { name: "Tag filter" })).toHaveTextContent("Tag: work");
    expect(screen.getByRole("status", { name: "Tag filter" })).not.toHaveTextContent("Clear filter");

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));

    const heading = screen.getByRole("heading", { name: "Saved" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAttribute("tabindex", "-1");
  });

  it("marks the tag buttons matching the active filter (any ASCII case) with aria-current", async () => {
    server();
    await renderAndFilter("A", "work");
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));

    expect(tagButton("A", "work")).toHaveAttribute("aria-current", "true");
    expect(tagButton("C", "Work")).toHaveAttribute("aria-current", "true");
    expect(tagButton("C", "home")).not.toHaveAttribute("aria-current");
  });

  it("AC43: a fresh mount starts unfiltered", async () => {
    const fetchMock = server();
    const { unmount } = render(<Bookmarks />);
    await screen.findByRole("link", { name: "A" });
    fireEvent.click(tagButton("A", "work"));
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));
    unmount();
    fetchMock.mockClear();

    render(<Bookmarks />);

    await waitFor(() => expect(titles()).toEqual(["C", "B", "A"]));
    expect(getUrls(fetchMock)).toEqual(["/bookmarks"]);
    expect(indicator()).toBeNull();
  });
});

describe("star button (favorites)", () => {
  // Newest first: C (favorite), B, A (oldest).
  const A = bookmark(1, "A");
  const B = bookmark(2, "B");
  const C = bookmark(3, "C", [], { favorite: true });

  type Reply = () => Promise<unknown>;
  function server({
    list = [C, B, A],
    get = {},
    patch,
    post,
  }: { list?: Bookmark[]; get?: Record<string, Reply>; patch?: Reply; post?: Reply } = {}) {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") return patch!();
      if (init?.method === "POST") return post!();
      if (!init?.method && get[url]) return get[url]();
      if (url === "/bookmarks" && !init?.method) return response(200, list);
      throw new Error(`Unexpected ${init?.method ?? "GET"} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const patchCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
  const patchUrls = (fetchMock: ReturnType<typeof vi.fn>) => patchCalls(fetchMock).map(([url]) => url);
  const notFound = () => response(404, { error: { message: "Bookmark not found", fields: {} } });

  function deferred() {
    let resolve!: (value: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  const star = (title: string) => screen.getByRole("button", { name: `Favorite ${title}` });
  const titles = () =>
    within(screen.getByRole("list", { name: "Saved bookmarks" }))
      .getAllByRole("link")
      .map((a) => a.textContent);
  const count = () => document.querySelector(".count")?.textContent;

  async function renderList() {
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "A" });
  }

  it("AC16: shows a star with name, aria-pressed, tooltip and filled or outline icon", async () => {
    server();
    await renderList();

    expect(star("C")).toHaveAttribute("aria-pressed", "true");
    expect(star("C")).toHaveAttribute("title", "Remove from favorites");
    expect(star("C").querySelector("svg")).toHaveAttribute("fill", "currentColor");
    expect(star("C").querySelector("svg")).toHaveAttribute("aria-hidden", "true");

    expect(star("A")).toHaveAttribute("aria-pressed", "false");
    expect(star("A")).toHaveAttribute("title", "Add to favorites");
    expect(star("A").querySelector("svg")).toHaveAttribute("fill", "none");
    expect(star("A")).toHaveAttribute("type", "button");

    // D2: the star sits just before the delete button.
    const row = screen.getByRole("link", { name: "A" }).closest("li")!;
    expect(star("A").nextElementSibling).toBe(within(row).getByRole("button", { name: "Delete A" }));
  });

  it("AC17: marking sends one PATCH and flips the star, keeping position and count", async () => {
    const fetchMock = server({ patch: () => response(200, { ...B, favorite: true }) });
    await renderList();
    expect(count()).toBe("3");
    fetchMock.mockClear();

    fireEvent.click(star("B"));

    await waitFor(() => expect(star("B")).toHaveAttribute("aria-pressed", "true"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/bookmarks/2", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favorite: true }),
    });
    expect(star("B")).toHaveAttribute("title", "Remove from favorites");
    expect(star("B").querySelector("svg")).toHaveAttribute("fill", "currentColor");
    expect(titles()).toEqual(["C", "B", "A"]);
    expect(count()).toBe("3");
    expect(star("B")).toBeEnabled();
  });

  it("AC18: unmarking sends one PATCH with favorite false and keeps the position", async () => {
    const fetchMock = server({ patch: () => response(200, { ...C, favorite: false }) });
    await renderList();
    fetchMock.mockClear();

    fireEvent.click(star("C"));

    await waitFor(() => expect(star("C")).toHaveAttribute("aria-pressed", "false"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/bookmarks/3", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favorite: false }),
    });
    expect(star("C").querySelector("svg")).toHaveAttribute("fill", "none");
    expect(titles()).toEqual(["C", "B", "A"]);
    expect(count()).toBe("3");
  });

  it("AC19: while the PATCH is pending the clicked star is disabled and unchanged, others stay enabled", async () => {
    const fetchMock = server({ patch: () => new Promise(() => {}) });
    await renderList();

    fireEvent.click(star("B"));

    await waitFor(() => expect(star("B")).toBeDisabled());
    expect(star("B")).toHaveAttribute("aria-pressed", "false");
    expect(star("A")).toBeEnabled();
    expect(star("C")).toBeEnabled();

    // A second click on the disabled star sends nothing more (D7).
    fireEvent.click(star("B"));
    expect(patchCalls(fetchMock)).toHaveLength(1);
  });

  it("AC19: tracks each star separately when two requests are in flight", async () => {
    const first = deferred();
    const second = deferred();
    const replies = [first, second];
    const fetchMock = server({ patch: () => replies.shift()!.promise });
    await renderList();

    fireEvent.click(star("A"));
    fireEvent.click(star("B"));
    await waitFor(() => expect(star("B")).toBeDisabled());
    expect(star("A")).toBeDisabled();

    await act(async () => {
      first.resolve(await response(200, { ...A, favorite: true }));
    });

    expect(star("A")).toBeEnabled();
    expect(star("A")).toHaveAttribute("aria-pressed", "true");
    expect(star("B")).toBeDisabled();
    expect(star("B")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(star("B"));
    expect(patchUrls(fetchMock)).toEqual(["/bookmarks/1", "/bookmarks/2"]);

    await act(async () => {
      second.resolve(await response(200, { ...B, favorite: true }));
    });
    expect(star("B")).toBeEnabled();
    expect(star("B")).toHaveAttribute("aria-pressed", "true");
  });

  it("leaves a list that is reloading alone when a PATCH succeeds, then shows only the new list", async () => {
    const pending = deferred();
    const reload = deferred();
    const W = bookmark(1, "A", ["work"]);
    const fetchMock = server({
      list: [bookmark(2, "B"), W],
      get: { "/bookmarks?tag=work": () => reload.promise },
      patch: () => pending.promise,
    });
    await renderList();
    fireEvent.click(star("B"));
    fireEvent.click(screen.getByRole("button", { name: "Filter by tag work" }));
    await screen.findByText("Loading bookmarks…");

    await act(async () => {
      pending.resolve(await response(200, { ...bookmark(2, "B"), favorite: true }));
    });

    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Saved bookmarks" })).not.toBeInTheDocument();

    await act(async () => {
      reload.resolve(await response(200, [W]));
    });

    expect(titles()).toEqual(["A"]);
    expect(star("A")).toHaveAttribute("aria-pressed", "false");
    expect(patchUrls(fetchMock)).toEqual(["/bookmarks/2"]);
  });

  it("AC20: a 500 shows the alert, keeps the star state and re-enables it", async () => {
    server({ patch: () => response(500, {}) });
    await renderList();

    fireEvent.click(star("B"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/^Could not update favorite: /);
    expect(alert).toHaveTextContent("Could not update favorite: Request failed (500)");
    expect(star("B")).toHaveAttribute("aria-pressed", "false");
    expect(star("B")).toBeEnabled();
    expect(titles()).toEqual(["C", "B", "A"]);
  });

  it("AC20: a network error shows the alert, keeps the star state and re-enables it", async () => {
    server({ patch: () => Promise.reject(new Error("Network down")) });
    await renderList();

    fireEvent.click(star("C"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not update favorite: Network down");
    expect(star("C")).toHaveAttribute("aria-pressed", "true");
    expect(star("C")).toBeEnabled();
  });

  it("AC20: the alert clears when a star is clicked again", async () => {
    let reply: Reply = () => response(500, {});
    server({ patch: () => reply() });
    await renderList();
    fireEvent.click(star("B"));
    await screen.findByRole("alert");

    reply = () => new Promise(() => {});
    fireEvent.click(star("A"));

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("AC21: a 404 removes the bookmark without an alert and focuses the Saved heading", async () => {
    const fetchMock = server({ patch: notFound });
    await renderList();
    fetchMock.mockClear();
    star("B").focus();

    fireEvent.click(star("B"));

    await waitFor(() => expect(screen.queryByRole("link", { name: "B" })).not.toBeInTheDocument());
    expect(titles()).toEqual(["C", "A"]);
    expect(count()).toBe("2");
    expect(screen.queryByText(/Could not update favorite/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Saved" })).toHaveFocus();
    // Exactly the one PATCH, and no refetch of the list after the 404.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(patchUrls(fetchMock)).toEqual(["/bookmarks/2"]);
  });

  it("AC21: a 404 does not move focus the user has moved elsewhere", async () => {
    const pending = deferred();
    server({ patch: () => pending.promise });
    await renderList();
    star("B").focus();
    fireEvent.click(star("B"));
    const urlInput = screen.getByLabelText("URL");
    urlInput.focus();

    await act(async () => {
      pending.resolve(await notFound());
    });

    expect(screen.queryByRole("link", { name: "B" })).not.toBeInTheDocument();
    expect(urlInput).toHaveFocus();
  });

  it("AC21: a 404 while the list is reloading removes nothing and moves no focus", async () => {
    const pending = deferred();
    const reload = deferred();
    server({
      list: [bookmark(1, "A", ["work"]), bookmark(2, "B")],
      get: { "/bookmarks?tag=work": () => reload.promise },
      patch: () => pending.promise,
    });
    await renderList();
    fireEvent.click(star("B"));
    const tag = screen.getByRole("button", { name: "Filter by tag work" });
    fireEvent.click(tag); // The list goes null; focus moves to "Clear filter".
    await screen.findByText("Loading bookmarks…");
    // Focus on <body> would count as "lost with the row", so only the null-list check keeps it here.
    (document.activeElement as HTMLElement).blur();
    expect(document.body).toHaveFocus();

    await act(async () => {
      pending.resolve(await notFound());
    });

    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
    expect(document.body).toHaveFocus();
    expect(screen.getByRole("heading", { name: "Saved" })).not.toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("AC22: after a remount the star shows the favorite state the server returns", async () => {
    const fetchMock = server({ patch: () => response(200, { ...B, favorite: true }) });
    const { unmount } = render(<Bookmarks />);
    await screen.findByRole("link", { name: "B" });
    fireEvent.click(star("B"));
    await waitFor(() => expect(star("B")).toHaveAttribute("aria-pressed", "true"));
    unmount();

    // The server now returns B as a favorite.
    fetchMock.mockImplementation(() => response(200, [C, { ...B, favorite: true }, A]));
    render(<Bookmarks />);

    await screen.findByRole("link", { name: "B" });
    expect(star("B")).toHaveAttribute("aria-pressed", "true");
    expect(star("A")).toHaveAttribute("aria-pressed", "false");
  });

  it("AC38: the add form has no favorite control and the POST body is unchanged", async () => {
    const fetchMock = server({ post: () => response(201, bookmark(9, "Fresh")) });
    await renderList();

    const form = screen.getByRole("button", { name: "Save bookmark" }).closest("form")!;
    const named = [...form.querySelectorAll("input, button, select, textarea, [role]")].filter((el) =>
      /favorite/i.test(
        [
          el.getAttribute("aria-label"),
          el.getAttribute("title"),
          el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent,
          el.textContent,
        ]
          .filter(Boolean)
          .join(" "),
      ),
    );
    expect(named).toEqual([]);
    expect(within(form).queryByRole("button", { name: /favorite/i })).toBeNull();
    expect(within(form).queryByRole("checkbox")).toBeNull();

    fillAndSubmit("https://example.com/9", "Fresh");

    await screen.findByRole("link", { name: "Fresh" });
    expect(postedBody(fetchMock)).toEqual({ url: "https://example.com/9", title: "Fresh", tags: [] });
  });

  it("AC38, AC39: a new bookmark appears at the top with an unpressed star", async () => {
    server({ post: () => response(201, bookmark(9, "Fresh")) });
    await renderList();

    fillAndSubmit("https://example.com/9", "Fresh");

    await screen.findByRole("link", { name: "Fresh" });
    expect(titles()).toEqual(["Fresh", "C", "B", "A"]);
    expect(star("Fresh")).toHaveAttribute("aria-pressed", "false");
    expect(star("Fresh")).toHaveAttribute("title", "Add to favorites");
    expect(count()).toBe("4");
  });
});

describe("favorites only view", () => {
  // AC12 fixture, newest first: D (favorite, Work), C (favorite, home), B (work), A (favorite, work).
  const A = bookmark(1, "A", ["work"], { favorite: true });
  const B = bookmark(2, "B", ["work"]);
  const C = bookmark(3, "C", ["home"], { favorite: true });
  const D = bookmark(4, "D", ["Work"], { favorite: true });
  const lists: Record<string, Bookmark[]> = {
    "/bookmarks": [D, C, B, A],
    "/bookmarks?favorite=true": [D, C, A],
    "/bookmarks?tag=work": [D, B, A],
    "/bookmarks?tag=work&favorite=true": [D, A],
    "/bookmarks?tag=home": [C],
    "/bookmarks?tag=home&favorite=true": [C],
  };

  type Reply = () => Promise<unknown>;
  function server({
    get = {},
    post,
    patch,
    del,
  }: { get?: Record<string, Reply>; post?: Reply; patch?: Reply; del?: Reply } = {}) {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return post!();
      if (init?.method === "PATCH") return patch!();
      if (init?.method === "DELETE") return del!();
      if (get[url]) return get[url]();
      if (lists[url]) return response(200, lists[url]);
      throw new Error(`Unexpected GET ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const getUrls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([, init]) => !(init as RequestInit | undefined)?.method).map(([url]) => url);

  function deferred() {
    let resolve!: (value: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  const toggle = () => screen.getByRole("button", { name: "Favorites only" });
  const titles = () =>
    within(screen.getByRole("list", { name: "Saved bookmarks" }))
      .getAllByRole("link")
      .map((a) => a.textContent);
  const tagButton = (title: string, tag: string) =>
    within(screen.getByRole("link", { name: title }).closest("li")!).getByRole("button", {
      name: `Filter by tag ${tag}`,
    });
  const star = (title: string) => screen.getByRole("button", { name: `Favorite ${title}` });
  const stars = () => screen.queryAllByRole("button", { name: /^Favorite / });
  const indicator = () => screen.queryByText(/^Tag:/)?.parentElement ?? null;
  const count = () => document.querySelector(".count")?.textContent;
  const otherEmptyStates = [
    "No bookmarks yet.",
    "No favorite bookmarks yet.",
    "Star a bookmark to see it here.",
    /^No bookmarks tagged/,
    /^No favorite bookmarks tagged/,
  ];
  const expectOnlyEmptyState = (...shown: string[]) => {
    for (const text of shown) expect(screen.getByText(text)).toBeInTheDocument();
    const isShown = (t: string | RegExp) => shown.some((s) => (typeof t === "string" ? s === t : t.test(s)));
    for (const text of otherEmptyStates.filter((t) => !isShown(t)))
      expect(screen.queryByText(text)).not.toBeInTheDocument();
  };

  async function renderList() {
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "A" });
  }

  async function renderFavorites() {
    await renderList();
    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["D", "C", "A"]));
  }

  async function renderFavoritesWithTag() {
    await renderList();
    fireEvent.click(tagButton("A", "work"));
    await waitFor(() => expect(titles()).toEqual(["D", "B", "A"]));
    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["D", "A"]));
  }

  it("renders the toggle in the Saved header as an unpressed button", async () => {
    server();
    await renderList();

    expect(toggle()).toHaveAttribute("type", "button");
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(toggle().closest(".list-header")).toContainElement(screen.getByRole("heading", { name: "Saved" }));
  });

  it("AC23: while the first list loads, the toggle shows unpressed and no stars show", async () => {
    server({ get: { "/bookmarks": () => new Promise(() => {}) } });
    render(<Bookmarks />);

    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
    expect(stars()).toHaveLength(0);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
  });

  it("AC24: when the first load fails, the toggle shows unpressed and no stars show", async () => {
    server({ get: { "/bookmarks": () => response(500, {}) } });
    render(<Bookmarks />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load bookmarks: Request failed (500)");
    expect(stars()).toHaveLength(0);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
  });

  it("AC25: with no bookmarks, the empty state and an unpressed toggle show", async () => {
    server({ get: { "/bookmarks": () => response(200, []) } });
    render(<Bookmarks />);

    await screen.findByText("No bookmarks yet.");
    expectOnlyEmptyState("No bookmarks yet.");
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
  });

  it("AC26: turning it on requests favorites only and shows them newest first with the count", async () => {
    const fetchMock = server({
      get: {
        "/bookmarks": () => response(200, [C, B, A]),
        "/bookmarks?favorite=true": () => response(200, [C, A]),
      },
    });
    await renderList();
    expect(count()).toBe("3");
    toggle().focus();

    fireEvent.click(toggle());

    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));
    expect(count()).toBe("2");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true"]);
    // The toggle is never unmounted, so focus stays on it.
    expect(toggle()).toHaveFocus();
  });

  it("AC27: turning it off requests the full list and shows the total", async () => {
    const fetchMock = server();
    await renderFavorites();

    fireEvent.click(toggle());

    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(titles()).toEqual(["D", "C", "B", "A"]));
    expect(count()).toBe("4");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true", "/bookmarks"]);
  });

  it("AC28: while the favorites list loads, the loading text shows and the toggle is pressed", async () => {
    server({ get: { "/bookmarks?favorite=true": () => new Promise(() => {}) } });
    await renderList();

    fireEvent.click(toggle());

    expect(await screen.findByText("Loading bookmarks…")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Saved bookmarks" })).not.toBeInTheDocument();
    expect(stars()).toHaveLength(0);
    expect(count()).toBeUndefined();
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
  });

  it.each([
    ["a 500", () => response(500, {}), "Request failed (500)"],
    ["a network error", () => Promise.reject(new Error("Network down")), "Network down"],
  ])("AC29: after %s the toggle stays pressed, and a second click shows the full list", async (_label, reply, message) => {
    const fetchMock = server({ get: { "/bookmarks?favorite=true": reply } });
    await renderList();

    fireEvent.click(toggle());

    expect(await screen.findByRole("alert")).toHaveTextContent(`Could not load bookmarks: ${message}`);
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Loading bookmarks…")).not.toBeInTheDocument();

    fireEvent.click(toggle());

    await waitFor(() => expect(titles()).toEqual(["D", "C", "B", "A"]));
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true", "/bookmarks"]);
  });

  it("AC30: with no favorites, the favorites empty state and hint show instead of No bookmarks yet.", async () => {
    server({ get: { "/bookmarks?favorite=true": () => response(200, []) } });
    await renderList();

    fireEvent.click(toggle());

    await screen.findByText("No favorite bookmarks yet.");
    expectOnlyEmptyState("No favorite bookmarks yet.", "Star a bookmark to see it here.");
    expect(screen.getByText("Star a bookmark to see it here.")).toHaveClass("muted");
    expect(count()).toBeUndefined();
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
  });

  it("AC31: unmarking removes the bookmark, and unmarking the last shows the empty state with the view on", async () => {
    const replies = [response(200, { ...C, favorite: false }), response(200, { ...A, favorite: false })];
    const fetchMock = server({
      get: { "/bookmarks?favorite=true": () => response(200, [C, A]) },
      patch: () => replies.shift()!,
    });
    await renderList();
    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["C", "A"]));
    star("C").focus();

    fireEvent.click(star("C"));

    await waitFor(() => expect(titles()).toEqual(["A"]));
    expect(count()).toBe("1");
    // The focused star went with its row, so focus moves to the Saved heading.
    expect(screen.getByRole("heading", { name: "Saved" })).toHaveFocus();

    star("A").focus();
    fireEvent.click(star("A"));

    await screen.findByText("No favorite bookmarks yet.");
    expectOnlyEmptyState("No favorite bookmarks yet.", "Star a bookmark to see it here.");
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Saved" })).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // No refetch: the list changes only from the PATCH replies.
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true"]);
  });

  it("AC31: unmarking in the favorites view leaves focus the user moved elsewhere", async () => {
    const pending = deferred();
    server({ patch: () => pending.promise });
    await renderFavorites();
    star("C").focus();
    fireEvent.click(star("C"));
    const urlInput = screen.getByLabelText("URL");
    urlInput.focus();

    await act(async () => {
      pending.resolve(await response(200, { ...C, favorite: false }));
    });

    expect(titles()).toEqual(["D", "A"]);
    expect(urlInput).toHaveFocus();
  });

  it("AC18 still holds after the view is turned off: an unmark updates the row in place", async () => {
    server({ patch: () => response(200, { ...C, favorite: false }) });
    await renderFavorites();
    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["D", "C", "B", "A"]));

    fireEvent.click(star("C"));

    await waitFor(() => expect(star("C")).toHaveAttribute("aria-pressed", "false"));
    expect(titles()).toEqual(["D", "C", "B", "A"]);
  });

  it("a mark that resolves in the favorites view updates the row in place", async () => {
    // Only reachable by the accepted race (the star was clicked before the view changed); it must not be removed.
    server({ patch: () => response(200, { ...C, favorite: true }) });
    await renderFavorites();

    fireEvent.click(star("C"));

    await waitFor(() => expect(star("C")).toBeEnabled());
    expect(titles()).toEqual(["D", "C", "A"]);
    expect(star("C")).toHaveAttribute("aria-pressed", "true");
  });

  it("an unmark that resolves after the view was turned off keeps the bookmark in the full list", async () => {
    const pending = deferred();
    server({ patch: () => pending.promise });
    await renderFavorites();
    fireEvent.click(star("C"));
    await waitFor(() => expect(star("C")).toBeDisabled());

    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["D", "C", "B", "A"]));
    await act(async () => {
      pending.resolve(await response(200, { ...C, favorite: false }));
    });

    expect(titles()).toEqual(["D", "C", "B", "A"]);
    expect(star("C")).toHaveAttribute("aria-pressed", "false");
    expect(star("C")).toBeEnabled();
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
  });

  it("an unmark that resolves after the view was turned on removes the bookmark from the favorites view", async () => {
    const pending = deferred();
    server({ patch: () => pending.promise });
    await renderList();
    fireEvent.click(star("C"));
    await waitFor(() => expect(star("C")).toBeDisabled());

    fireEvent.click(toggle());
    // The favorites list was served before the PATCH finished, so it still includes C.
    await waitFor(() => expect(titles()).toEqual(["D", "C", "A"]));
    await act(async () => {
      pending.resolve(await response(200, { ...C, favorite: false }));
    });

    expect(titles()).toEqual(["D", "A"]);
    expect(count()).toBe("2");
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
  });

  it("AC32: deleting the only favorite shows the favorites empty state and the view stays on", async () => {
    server({
      get: { "/bookmarks?favorite=true": () => response(200, [A]) },
      del: () => response(204, undefined),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderList();
    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["A"]));

    fireEvent.click(screen.getByRole("button", { name: "Delete A" }));

    await screen.findByText("No favorite bookmarks yet.");
    expectOnlyEmptyState("No favorite bookmarks yet.", "Star a bookmark to see it here.");
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
  });

  it("AC33: a fresh mount starts with the view off and requests the full list", async () => {
    const fetchMock = server();
    const { unmount } = render(<Bookmarks />);
    await screen.findByRole("link", { name: "A" });
    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["D", "C", "A"]));
    unmount();
    fetchMock.mockClear();

    render(<Bookmarks />);

    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(titles()).toEqual(["D", "C", "B", "A"]));
    expect(getUrls(fetchMock)).toEqual(["/bookmarks"]);
  });

  it("ignores a stale favorites response that arrives after the view was turned off", async () => {
    const favorites = deferred();
    server({ get: { "/bookmarks?favorite=true": () => favorites.promise } });
    await renderList();
    fireEvent.click(toggle());
    await screen.findByText("Loading bookmarks…");
    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["D", "C", "B", "A"]));

    await act(async () => {
      favorites.resolve(await response(200, [D, C, A]));
    });

    expect(titles()).toEqual(["D", "C", "B", "A"]);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
  });

  it("AC34: with the tag filter on, turning it on requests both filters and keeps the indicator", async () => {
    const fetchMock = server();
    await renderList();
    fireEvent.click(tagButton("A", "work"));
    await waitFor(() => expect(titles()).toEqual(["D", "B", "A"]));

    fireEvent.click(toggle());

    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(titles()).toEqual(["D", "A"]));
    expect(count()).toBe("2");
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(screen.getAllByRole("button", { name: "Clear filter" })).toHaveLength(1);
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks?tag=work&favorite=true"]);
  });

  it("AC34: turning it off with the tag filter on keeps the tag filter (D5)", async () => {
    const fetchMock = server();
    await renderFavoritesWithTag();

    fireEvent.click(toggle());

    await waitFor(() => expect(titles()).toEqual(["D", "B", "A"]));
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?tag=work");
  });

  it("AC34: percent-encodes the tag when combined with favorites", async () => {
    const special = bookmark(5, "Cpp", ["#c++"], { favorite: true });
    const fetchMock = server({
      get: {
        "/bookmarks": () => response(200, [special, A]),
        "/bookmarks?tag=%23c%2B%2B": () => response(200, [special]),
        "/bookmarks?tag=%23c%2B%2B&favorite=true": () => response(200, [special]),
      },
    });
    await renderList();
    fireEvent.click(tagButton("Cpp", "#c++"));
    await waitFor(() => expect(titles()).toEqual(["Cpp"]));

    fireEvent.click(toggle());

    await waitFor(() => expect(toggle()).toHaveAttribute("aria-pressed", "true"));
    await waitFor(() => expect(titles()).toEqual(["Cpp"]));
    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?tag=%23c%2B%2B",
      "/bookmarks?tag=%23c%2B%2B&favorite=true",
    ]);
  });

  it("AC35: clicking a tag in the favorites view keeps it on and requests both filters", async () => {
    const fetchMock = server();
    await renderFavorites();
    const tag = tagButton("A", "work");
    tag.focus();

    fireEvent.click(tag);

    await waitFor(() => expect(titles()).toEqual(["D", "A"]));
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true", "/bookmarks?tag=work&favorite=true"]);
    // Existing tag-click focus behaviour is unchanged.
    expect(screen.getByRole("button", { name: "Clear filter" })).toHaveFocus();
  });

  it("AC36: with both filters and no match, only the combined empty state and one Clear filter show", async () => {
    server({ get: { "/bookmarks?tag=work&favorite=true": () => response(200, []) } });
    await renderList();
    fireEvent.click(tagButton("A", "work"));
    await waitFor(() => expect(titles()).toEqual(["D", "B", "A"]));

    fireEvent.click(toggle());

    await screen.findByText("No favorite bookmarks tagged “work”.");
    expectOnlyEmptyState("No favorite bookmarks tagged “work”.");
    expect(screen.getAllByRole("button", { name: "Clear filter" })).toHaveLength(1);
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(count()).toBeUndefined();
  });

  it("D12: a tag-only empty state is unchanged when the view is off", async () => {
    server({ get: { "/bookmarks?tag=work": () => response(200, []) } });
    await renderList();

    fireEvent.click(tagButton("A", "work"));

    await screen.findByText("No bookmarks tagged “work”.");
    expectOnlyEmptyState("No bookmarks tagged “work”.");
  });

  it("AC37: Clear filter removes only the tag and shows all favorites", async () => {
    const fetchMock = server();
    await renderFavoritesWithTag();

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));

    await waitFor(() => expect(titles()).toEqual(["D", "C", "A"]));
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(indicator()).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filter" })).not.toBeInTheDocument();
    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?favorite=true");
    expect(screen.getByRole("heading", { name: "Saved" })).toHaveFocus();
  });

  it("AC40: creating a bookmark turns the view off and refetches the full list", async () => {
    const fresh = bookmark(9, "Fresh");
    let fullCalls = 0;
    const fetchMock = server({
      get: { "/bookmarks": () => response(200, ++fullCalls === 1 ? [D, C, B, A] : [fresh, D, C, B, A]) },
      post: () => response(201, fresh),
    });
    await renderFavorites();

    fillAndSubmit("https://example.com/9", "Fresh");

    await waitFor(() => expect(titles()).toEqual(["Fresh", "D", "C", "B", "A"]));
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(indicator()).toBeNull();
    expect(star("Fresh")).toHaveAttribute("aria-pressed", "false");
    expect(count()).toBe("5");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true", "/bookmarks"]);
    expect(screen.getByLabelText("URL")).toHaveValue("");
  });

  it("AC40: refetches even when the favorites list is still loading", async () => {
    const fresh = bookmark(9, "Fresh");
    const favorites = deferred();
    let fullCalls = 0;
    const fetchMock = server({
      get: {
        "/bookmarks": () => response(200, ++fullCalls === 1 ? [D, C, B, A] : [fresh, D, C, B, A]),
        "/bookmarks?favorite=true": () => favorites.promise,
      },
      post: () => response(201, fresh),
    });
    await renderList();
    fireEvent.click(toggle());
    await screen.findByText("Loading bookmarks…");

    fillAndSubmit("https://example.com/9", "Fresh");

    await waitFor(() => expect(titles()).toEqual(["Fresh", "D", "C", "B", "A"]));
    await act(async () => {
      favorites.resolve(await response(200, [D, C, A]));
    });
    expect(titles()).toEqual(["Fresh", "D", "C", "B", "A"]);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true", "/bookmarks"]);
  });

  it("D11: a create that resolves after the view was turned on turns it off and refetches the full list", async () => {
    const fresh = bookmark(9, "Fresh");
    const post = deferred();
    let fullCalls = 0;
    const fetchMock = server({
      get: { "/bookmarks": () => response(200, ++fullCalls === 1 ? [D, C, B, A] : [fresh, D, C, B, A]) },
      post: () => post.promise,
    });
    await renderList();
    fillAndSubmit("https://example.com/9", "Fresh");

    fireEvent.click(toggle());
    await waitFor(() => expect(titles()).toEqual(["D", "C", "A"]));
    await act(async () => {
      post.resolve(await response(201, fresh));
    });

    await waitFor(() => expect(titles()).toEqual(["Fresh", "D", "C", "B", "A"]));
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(indicator()).toBeNull();
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true", "/bookmarks"]);
  });

  it("AC41: a new bookmark with the tag (any case) turns the view off, keeps the tag and refetches it", async () => {
    const fresh = bookmark(9, "Fresh", ["Work", "news"]);
    let workCalls = 0;
    const fetchMock = server({
      get: { "/bookmarks?tag=work": () => response(200, ++workCalls === 1 ? [D, B, A] : [fresh, D, B, A]) },
      post: () => response(201, fresh),
    });
    await renderFavoritesWithTag();

    fillAndSubmit("https://example.com/9", "Fresh", "Work, news");

    await waitFor(() => expect(titles()).toEqual(["Fresh", "D", "B", "A"]));
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(indicator()).toHaveTextContent("Tag: work");
    expect(screen.getAllByRole("button", { name: "Clear filter" })).toHaveLength(1);
    expect(count()).toBe("4");
    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?tag=work",
      "/bookmarks?tag=work&favorite=true",
      "/bookmarks?tag=work",
    ]);
  });

  it.each([
    ["a different tag", ["home"]],
    ["no tags", []],
  ])("AC42: a new bookmark with %s turns the view off, clears the tag and refetches the full list", async (_label, tags) => {
    const fresh = bookmark(9, "Fresh", tags);
    let fullCalls = 0;
    const fetchMock = server({
      get: { "/bookmarks": () => response(200, ++fullCalls === 1 ? [D, C, B, A] : [fresh, D, C, B, A]) },
      post: () => response(201, fresh),
    });
    await renderFavoritesWithTag();
    const save = screen.getByRole("button", { name: "Save bookmark" });
    save.focus();

    fillAndSubmit("https://example.com/9", "Fresh", tags.join(", "));

    await waitFor(() => expect(titles()).toEqual(["Fresh", "D", "C", "B", "A"]));
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(indicator()).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filter" })).not.toBeInTheDocument();
    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?tag=work",
      "/bookmarks?tag=work&favorite=true",
      "/bookmarks",
    ]);
    // The refetch is not a user filter action, so focus stays where it was.
    expect(save).toHaveFocus();
  });

  it("AC39: with the view off, creating still prepends without a refetch", async () => {
    const fresh = bookmark(9, "Fresh");
    const fetchMock = server({ post: () => response(201, fresh) });
    await renderList();

    fillAndSubmit("https://example.com/9", "Fresh");

    await waitFor(() => expect(titles()).toEqual(["Fresh", "D", "C", "B", "A"]));
    expect(getUrls(fetchMock)).toEqual(["/bookmarks"]);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
  });
});

describe("search box and requests", () => {
  // Spec fixture, newest first: D (favorite, Reading), C (work, reading), B (Recipes, home), A (frontend).
  const A = bookmark(1, "React hooks guide", ["frontend"]);
  const B = bookmark(2, "Pasta recipes", ["Recipes", "home"]);
  const C = bookmark(3, "100% Rust", ["work", "reading"]);
  const D = bookmark(4, "Weekend reading list", ["Reading"], { favorite: true });
  const CPP = bookmark(5, "C++ tips");
  const ALL = ["Weekend reading list", "100% Rust", "Pasta recipes", "React hooks guide"];
  const lists: Record<string, Bookmark[]> = {
    "/bookmarks": [D, C, B, A],
    "/bookmarks?tag=work": [C],
    "/bookmarks?favorite=true": [D],
    "/bookmarks?search=rea": [D, C, A],
    "/bookmarks?search=react": [A],
    "/bookmarks?search=rust": [C],
    "/bookmarks?search=read": [D, C],
    "/bookmarks?search=100%25": [C],
    "/bookmarks?search=c%2B%2B": [CPP],
    "/bookmarks?tag=work&search=rust": [C],
    "/bookmarks?favorite=true&search=read": [D],
    "/bookmarks?tag=Reading&favorite=true&search=read": [D],
    "/bookmarks?tag=work&favorite=true": [],
    "/bookmarks?tag=work&favorite=true&search=read": [],
  };

  type Reply = () => Promise<unknown>;
  function server({ get = {} }: { get?: Record<string, Reply> } = {}) {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method) throw new Error(`Unexpected ${init.method} ${url}`);
      if (get[url]) return get[url]();
      if (lists[url]) return response(200, lists[url]);
      throw new Error(`Unexpected GET ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const getUrls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([, init]) => !(init as RequestInit | undefined)?.method).map(([url]) => url);
  const searchGets = (fetchMock: ReturnType<typeof vi.fn>) =>
    getUrls(fetchMock).filter((u) => (u as string).includes("search="));

  function deferred() {
    let resolve!: (value: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  const searchbox = () => screen.getByRole("searchbox", { name: "Search bookmarks" }) as HTMLInputElement;
  const clearSearchButton = () => screen.queryByRole("button", { name: "Clear search" });
  const titles = () =>
    within(screen.getByRole("list", { name: "Saved bookmarks" }))
      .getAllByRole("link")
      .map((a) => a.textContent);
  // One change event per keystroke, with the cumulative value.
  const type = (value: string) => fireEvent.change(searchbox(), { target: { value } });
  const typeEach = (value: string) => {
    for (let i = 1; i <= value.length; i++) type(value.slice(0, i));
  };
  const advance = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  // Lets the mocked fetch's promise chain (fetch, json, setState) settle.
  async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => {});
  }
  const tagButton = (title: string, tag: string) =>
    within(screen.getByRole("link", { name: title }).closest("li")!).getByRole("button", {
      name: `Filter by tag ${tag}`,
    });

  // Renders and waits for the full list with real timers, then switches to fake timers.
  async function renderList() {
    const result = render(<Bookmarks />);
    await screen.findByRole("link", { name: "React hooks guide" });
    vi.useFakeTimers();
    return result;
  }

  // Types `query` and lets its debounced request load.
  async function searchFor(query: string) {
    type(query);
    advance(300);
    await flush();
  }

  it("AC24: shows a search landmark below the Saved header and above the tag filter status (D23)", async () => {
    server();
    await renderList();

    const landmark = screen.getByRole("search");
    const input = within(landmark).getByRole("searchbox", { name: "Search bookmarks" });
    expect(input).toHaveAttribute("type", "search");
    expect(input).toHaveAttribute("placeholder", "Search titles, URLs and tags");
    expect(input).toHaveValue("");
    expect(clearSearchButton()).not.toBeInTheDocument();

    const heading = screen.getByRole("heading", { name: "Saved" });
    const tagStatus = screen.getByRole("status", { name: "Tag filter" });
    expect(tagStatus).toHaveAccessibleName("Tag filter");
    expect(heading.compareDocumentPosition(landmark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(landmark.compareDocumentPosition(tagStatus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(landmark.contains(tagStatus)).toBe(false);
  });

  it("AC25: the search input is shown and enabled while the first list loads", () => {
    server({ get: { "/bookmarks": () => new Promise(() => {}) } });
    render(<Bookmarks />);
    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
    expect(searchbox()).toBeEnabled();
  });

  it("AC25: the search input is shown and enabled after the first list fails", async () => {
    server({ get: { "/bookmarks": () => Promise.reject(new Error("Network down")) } });
    render(<Bookmarks />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");
    expect(searchbox()).toBeEnabled();
  });

  it("AC25: the search input is shown and enabled with no bookmarks", async () => {
    server({ get: { "/bookmarks": () => response(200, []) } });
    render(<Bookmarks />);
    expect(await screen.findByText("No bookmarks yet.")).toBeInTheDocument();
    expect(searchbox()).toBeEnabled();
  });

  it("AC26: sends one search request 300 ms after the last keystroke, none while typing", async () => {
    const fetchMock = server();
    await renderList();

    type("r");
    advance(100);
    type("re");
    advance(100);
    type("rea");
    expect(searchGets(fetchMock)).toEqual([]);
    advance(299);
    expect(searchGets(fetchMock)).toEqual([]);
    advance(1);
    expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=rea"]);
    await flush();
    expect(titles()).toEqual(["Weekend reading list", "100% Rust", "React hooks guide"]);
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=rea"]);
  });

  it("AC27: Enter searches at once, the pause sends nothing more, and the add form is not submitted", async () => {
    const fetchMock = server();
    await renderList();

    typeEach("react");
    advance(100);
    // fireEvent returns false when the default action (a page reload) was prevented.
    expect(fireEvent.submit(screen.getByRole("search"))).toBe(false);
    expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=react"]);
    advance(500);
    expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=react"]);
    await flush();
    expect(titles()).toEqual(["React hooks guide"]);
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
  });

  it("AC27, D24: Enter cancels the pause, so a failed search is not retried when it ends", async () => {
    const fetchMock = server({ get: { "/bookmarks?search=react": () => Promise.reject(new Error("Network down")) } });
    await renderList();

    typeEach("react");
    advance(100);
    fireEvent.submit(screen.getByRole("search"));
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");
    advance(500);
    await flush();

    expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=react"]);
  });

  it("AC34, AC46: Clear search empties the input, loads the list without a search and focuses the input", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("react");
    expect(titles()).toEqual(["React hooks guide"]);

    const clear = clearSearchButton()!;
    expect(clear.tagName).toBe("BUTTON");
    expect(clear).toHaveAccessibleName("Clear search");
    expect(clear).toHaveAttribute("type", "button");
    clear.focus();
    fireEvent.click(clear);

    expect(searchbox()).toHaveValue("");
    expect(clearSearchButton()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(searchbox());
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=react", "/bookmarks"]);
    await flush();
    expect(titles()).toEqual(ALL);
    advance(500);
    expect(getUrls(fetchMock)).toHaveLength(3);
  });

  it("AC34: Clear search keeps the tag filter", async () => {
    const fetchMock = server();
    await renderList();
    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();
    await searchFor("rust");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks?tag=work&search=rust"]);

    fireEvent.click(clearSearchButton()!);

    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?tag=work");
    expect(document.activeElement).toBe(searchbox());
    await flush();
    expect(titles()).toEqual(["100% Rust"]);
    expect(screen.getByRole("status", { name: "Tag filter" })).toHaveTextContent("Tag: work");
  });

  it("AC35: Escape clears the search at once and focus stays on the input", async () => {
    const fetchMock = server();
    await renderList();
    searchbox().focus();
    await searchFor("react");

    // fireEvent returns false when the browser's own Escape handling was prevented.
    expect(fireEvent.keyDown(searchbox(), { key: "Escape" })).toBe(false);

    expect(searchbox()).toHaveValue("");
    expect(clearSearchButton()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(searchbox());
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=react", "/bookmarks"]);
    await flush();
    expect(titles()).toEqual(ALL);
    advance(500);
    expect(getUrls(fetchMock)).toHaveLength(3);
  });

  it("AC35: Escape on an empty input sends nothing", async () => {
    const fetchMock = server();
    await renderList();
    searchbox().focus();

    fireEvent.keyDown(searchbox(), { key: "Escape" });
    advance(500);
    await flush();

    expect(getUrls(fetchMock)).toEqual(["/bookmarks"]);
    expect(document.activeElement).toBe(searchbox());
  });

  it("AC35: Escape cancels a pending search", async () => {
    const fetchMock = server();
    await renderList();

    type("rea");
    fireEvent.keyDown(searchbox(), { key: "Escape" });
    advance(500);

    expect(searchbox()).toHaveValue("");
    // The shown list is already the one without a search, so nothing is sent.
    expect(getUrls(fetchMock)).toEqual(["/bookmarks"]);
  });

  it("AC35: Escape during IME composition does not clear the search", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("react");

    fireEvent.keyDown(searchbox(), { key: "Escape", isComposing: true });
    advance(500);

    expect(searchbox()).toHaveValue("react");
    expect(clearSearchButton()).toBeInTheDocument();
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=react"]);
  });

  it("AC36: deleting all the text loads the list without a search after the pause", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("react");

    type("");
    expect(clearSearchButton()).not.toBeInTheDocument();
    advance(299);
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=react"]);
    advance(1);
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=react", "/bookmarks"]);
    await flush();
    expect(titles()).toEqual(ALL);
  });

  it("AC36: deleting all the text keeps the tag filter", async () => {
    const fetchMock = server();
    await renderList();
    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();
    await searchFor("rust");

    type("");
    advance(300);

    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?tag=work");
    await flush();
    expect(titles()).toEqual(["100% Rust"]);
  });

  it("AC37: typing only spaces sends no request", async () => {
    const fetchMock = server();
    await renderList();

    typeEach("   ");
    advance(1000);
    fireEvent.submit(screen.getByRole("search"));
    await flush();

    expect(getUrls(fetchMock)).toEqual(["/bookmarks"]);
    expect(titles()).toEqual(ALL);
  });

  it("AC38: a trailing space sends no new request and the results stay", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("react");

    type("react ");
    advance(1000);
    fireEvent.submit(screen.getByRole("search"));
    await flush();

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=react"]);
    expect(titles()).toEqual(["React hooks guide"]);
    expect(searchbox()).toHaveValue("react ");
  });

  it("D12: typing back to the shown query sends nothing", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("react");

    type("reac");
    advance(100);
    type("react");
    advance(1000);

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=react"]);
  });

  it("AC39: only the latest search's results are shown when an older response arrives last", async () => {
    const rea = deferred();
    const react = deferred();
    server({ get: { "/bookmarks?search=rea": () => rea.promise, "/bookmarks?search=react": () => react.promise } });
    await renderList();

    typeEach("rea");
    advance(300);
    type("reac");
    type("react");
    fireEvent.submit(screen.getByRole("search"));

    react.resolve({ ok: true, status: 200, json: () => Promise.resolve([A]) });
    await flush();
    expect(titles()).toEqual(["React hooks guide"]);

    rea.resolve({ ok: true, status: 200, json: () => Promise.resolve([D, C, A]) });
    await flush();
    expect(titles()).toEqual(["React hooks guide"]);
  });

  it("AC39, D24: a stale failed response does not mark the latest search as failed", async () => {
    const rea = deferred();
    const fetchMock = server({ get: { "/bookmarks?search=rea": () => rea.promise } });
    await renderList();

    typeEach("rea");
    advance(300);
    type("reac");
    type("react");
    fireEvent.submit(screen.getByRole("search"));
    await flush();
    expect(titles()).toEqual(["React hooks guide"]);

    rea.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
    await flush();
    expect(titles()).toEqual(["React hooks guide"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    type("react ");
    advance(300);
    await flush();
    expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=rea", "/bookmarks?search=react"]);
  });

  it("AC40: the input's maxLength is SEARCH_MAX_LENGTH", async () => {
    server();
    await renderList();
    expect(searchbox().maxLength).toBe(SEARCH_MAX_LENGTH);
  });

  it("AC41: percent-encodes the search in the request", async () => {
    const fetchMock = server({ get: { "/bookmarks": () => response(200, [CPP, D, C, B, A]) } });
    await renderList();

    await searchFor("100%");
    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?search=100%25");
    expect(titles()).toEqual(["100% Rust"]);

    type("c++");
    fireEvent.submit(screen.getByRole("search"));
    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?search=c%2B%2B");
    await flush();
    expect(titles()).toEqual(["C++ tips"]);
  });

  it("AC41, AC58: search goes last after tag and favorite; without a search the URLs are unchanged", async () => {
    const fetchMock = server();
    await renderList();

    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();
    await searchFor("rust");
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    await flush();
    await searchFor("");
    fireEvent.click(screen.getByRole("button", { name: "Favorites only" }));
    await flush();
    await searchFor("read");
    fireEvent.click(tagButton("Weekend reading list", "Reading"));
    await flush();

    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?tag=work",
      "/bookmarks?tag=work&search=rust",
      "/bookmarks?search=rust",
      "/bookmarks",
      "/bookmarks?favorite=true",
      "/bookmarks?favorite=true&search=read",
      "/bookmarks?tag=Reading&favorite=true&search=read",
    ]);
  });

  it("AC41: tag, Favorites only and a search together use the exact URL", async () => {
    const fetchMock = server();
    await renderList();

    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Favorites only" }));
    await flush();
    await searchFor("read");

    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?tag=work",
      "/bookmarks?tag=work&favorite=true",
      "/bookmarks?tag=work&favorite=true&search=read",
    ]);
  });

  it("D25: a filter change while the pause is pending cancels it and uses the current trimmed input", async () => {
    const fetchMock = server();
    await renderList();

    type("  read ");
    advance(100);
    fireEvent.click(screen.getByRole("button", { name: "Favorites only" }));
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true&search=read"]);
    advance(1000);
    await flush();
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?favorite=true&search=read"]);
    expect(titles()).toEqual(["Weekend reading list"]);
    expect(searchbox()).toHaveValue("  read ");
  });

  it("D25: the cancelled pause does not retry a failed filter request when it ends", async () => {
    const fetchMock = server({
      get: { "/bookmarks?favorite=true&search=read": () => Promise.reject(new Error("Network down")) },
    });
    await renderList();

    type("  read ");
    advance(100);
    fireEvent.click(screen.getByRole("button", { name: "Favorites only" }));
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");
    advance(1000);
    await flush();

    expect(getUrls(fetchMock).filter((u) => u === "/bookmarks?favorite=true&search=read")).toHaveLength(1);
  });

  it("D24: after a failed search, the same trimmed query is requested again", async () => {
    let fail = true;
    const fetchMock = server({
      get: {
        "/bookmarks?search=react": () => (fail ? Promise.reject(new Error("Network down")) : response(200, [A])),
      },
    });
    await renderList();
    await searchFor("react");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");

    fail = false;
    type("react ");
    advance(300);
    await flush();

    expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=react", "/bookmarks?search=react"]);
    expect(titles()).toEqual(["React hooks guide"]);
  });

  it("AC42: a fresh mount starts with an empty search and requests the full list", async () => {
    const fetchMock = server();
    const { unmount } = await renderList();
    await searchFor("react");
    type("reac");
    unmount();
    // The pending debounce was cleared on unmount.
    advance(1000);
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=react"]);

    fetchMock.mockClear();
    render(<Bookmarks />);
    await flush();

    expect(searchbox()).toHaveValue("");
    expect(clearSearchButton()).not.toBeInTheDocument();
    expect(getUrls(fetchMock)).toEqual(["/bookmarks"]);
    expect(titles()).toEqual(ALL);
  });

  describe("AC43: keyboard order", () => {
    const tabbables = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
    // The tabbable elements after "Favorites only", up to and including the first one in the list.
    const afterFavoritesOnly = () => {
      const all = tabbables();
      const start = all.indexOf(screen.getByRole("button", { name: "Favorites only" }));
      const list = screen.getByRole("list", { name: "Saved bookmarks" });
      const end = all.findIndex((el) => list.contains(el));
      return all.slice(start + 1, end + 1);
    };
    const firstInList = () => within(screen.getByRole("list", { name: "Saved bookmarks" })).getAllByRole("link")[0];
    const expectNoPositiveTabIndex = () =>
      expect(Array.from(document.querySelectorAll<HTMLElement>("*")).filter((el) => el.tabIndex > 0)).toEqual([]);

    it("with no search and no tag: the input, then the list", async () => {
      server();
      await renderList();
      expect(afterFavoritesOnly()).toEqual([searchbox(), firstInList()]);
      expectNoPositiveTabIndex();
    });

    it("with a search: the input, Clear search, then the list", async () => {
      server();
      await renderList();
      await searchFor("react");
      expect(afterFavoritesOnly()).toEqual([searchbox(), clearSearchButton(), firstInList()]);
      expectNoPositiveTabIndex();
    });

    it("with a tag: the input, Clear filter, then the list", async () => {
      server();
      await renderList();
      fireEvent.click(tagButton("100% Rust", "work"));
      await flush();
      expect(afterFavoritesOnly()).toEqual([
        searchbox(),
        screen.getByRole("button", { name: "Clear filter" }),
        firstInList(),
      ]);
      expectNoPositiveTabIndex();
    });

    it("with a search and a tag: the input, Clear search, Clear filter, then the list", async () => {
      server();
      await renderList();
      fireEvent.click(tagButton("100% Rust", "work"));
      await flush();
      await searchFor("rust");
      expect(afterFavoritesOnly()).toEqual([
        searchbox(),
        clearSearchButton(),
        screen.getByRole("button", { name: "Clear filter" }),
        firstInList(),
      ]);
      expectNoPositiveTabIndex();
    });
  });
});

describe("search results states", () => {
  // Spec fixture, newest first: D (favorite, Reading), C (work, reading), B (Recipes, home), A (frontend).
  const A = bookmark(1, "React hooks guide", ["frontend"]);
  const B = bookmark(2, "Pasta recipes", ["Recipes", "home"]);
  const C = bookmark(3, "100% Rust", ["work", "reading"]);
  const D = bookmark(4, "Weekend reading list", ["Reading"], { favorite: true });
  const lists: Record<string, Bookmark[]> = {
    "/bookmarks": [D, C, B, A],
    "/bookmarks?search=react": [A],
    "/bookmarks?search=read": [D, C],
    "/bookmarks?search=zzz": [],
    "/bookmarks?search=rust": [C],
    "/bookmarks?tag=work": [C],
    "/bookmarks?tag=work&favorite=true": [],
    "/bookmarks?tag=work&favorite=true&search=zzz": [],
  };
  const OTHER_EMPTY_TEXTS = [
    "No bookmarks yet.",
    "No bookmarks tagged “work”.",
    "No favorite bookmarks yet.",
    "No favorite bookmarks tagged “work”.",
  ];

  type Reply = () => Promise<unknown>;
  function server({ get = {} }: { get?: Record<string, Reply> } = {}) {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method) throw new Error(`Unexpected ${init.method} ${url}`);
      if (get[url]) return get[url]();
      if (lists[url]) return response(200, lists[url]);
      throw new Error(`Unexpected GET ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const searchGets = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.map(([url]) => url as string).filter((u) => u.includes("search="));

  afterEach(() => {
    vi.useRealTimers();
  });

  const searchbox = () => screen.getByRole("searchbox", { name: "Search bookmarks" }) as HTMLInputElement;
  const clearSearchButton = () => screen.queryByRole("button", { name: "Clear search" });
  const resultStatus = () => screen.getByRole("status", { name: "Search results" });
  const count = () => document.querySelector(".count")?.textContent;
  const titles = () =>
    within(screen.getByRole("list", { name: "Saved bookmarks" }))
      .getAllByRole("link")
      .map((a) => a.textContent);
  const type = (value: string) => fireEvent.change(searchbox(), { target: { value } });
  const advance = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => {});
  }

  // Renders and waits for the first list with real timers, focuses the search input, then switches to
  // fake timers.
  async function renderList(firstTitle: string | null = "React hooks guide") {
    render(<Bookmarks />);
    if (firstTitle === null) await screen.findByText("No bookmarks yet.");
    else await screen.findByRole("link", { name: firstTitle });
    searchbox().focus();
    vi.useFakeTimers();
  }

  async function searchFor(query: string) {
    type(query);
    advance(300);
    await flush();
  }

  it("AC28: `react` shows only A, count 1, and the singular result status", async () => {
    server();
    await renderList();
    await searchFor("react");

    expect(titles()).toEqual(["React hooks guide"]);
    expect(count()).toBe("1");
    expect(resultStatus()).toHaveTextContent(/^1 result for “react”$/);
  });

  it("AC28: `read` shows D then C, count 2, and the plural result status", async () => {
    server();
    await renderList();
    await searchFor("read");

    expect(titles()).toEqual(["Weekend reading list", "100% Rust"]);
    expect(count()).toBe("2");
    expect(resultStatus()).toHaveTextContent(/^2 results for “read”$/);
  });

  it("AC29: while the search loads, shows the loading text, keeps the input value and focus, and the status is empty", async () => {
    server({ get: { "/bookmarks?search=react": () => new Promise(() => {}) } });
    await renderList();
    await searchFor("react");

    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
    expect(searchbox()).toHaveValue("react");
    expect(searchbox()).toHaveFocus();
    expect(resultStatus()).toBeInTheDocument();
    expect(resultStatus()).toBeEmptyDOMElement();
  });

  it("AC29: a new search clears the previous result status while it loads", async () => {
    server({ get: { "/bookmarks?search=rust": () => new Promise(() => {}) } });
    await renderList();
    await searchFor("react");
    const region = resultStatus();
    expect(region).toHaveTextContent(/^1 result for “react”$/);

    type("rust");
    advance(300);
    await flush();

    expect(resultStatus()).toBe(region);
    expect(region).toBeEmptyDOMElement();
    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();
  });

  it("AC39: the status and empty state describe the loaded search, not text still being typed", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("zzz");
    expect(resultStatus()).toHaveTextContent(/^No results for “zzz”$/);

    type("abc");
    advance(299);
    await flush();

    expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=zzz"]);
    expect(resultStatus()).toHaveTextContent(/^No results for “zzz”$/);
    expect(screen.getByText("No bookmarks match “zzz”.")).toBeInTheDocument();
    expect(screen.queryByText(/abc/)).not.toBeInTheDocument();
  });

  describe("AC30: a failed search", () => {
    function expectFailedState(message: string) {
      expect(screen.getByRole("alert").textContent).toMatch(/^Could not load bookmarks: /);
      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(searchbox()).toHaveValue("react");
      expect(searchbox()).toHaveFocus();
      expect(clearSearchButton()).toBeInTheDocument();
      expect(resultStatus()).toBeEmptyDOMElement();
    }

    it("on a 500: shows the alert and keeps the input; editing the query retries and shows the result", async () => {
      const fetchMock = server({ get: { "/bookmarks?search=react": () => response(500, {}) } });
      await renderList();
      await searchFor("react");
      expectFailedState("Request failed (500)");

      await searchFor("rust");

      expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=react", "/bookmarks?search=rust"]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(titles()).toEqual(["100% Rust"]);
      expect(resultStatus()).toHaveTextContent("1 result for “rust”");
    });

    it("on a network error: shows the alert; clicking Clear search retries and shows the full list", async () => {
      const fetchMock = server({ get: { "/bookmarks?search=react": () => Promise.reject(new Error("Network down")) } });
      await renderList();
      await searchFor("react");
      expectFailedState("Network down");

      fireEvent.click(clearSearchButton()!);
      await flush();

      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
        "/bookmarks",
        "/bookmarks?search=react",
        "/bookmarks",
      ]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(titles()).toEqual(["Weekend reading list", "100% Rust", "Pasta recipes", "React hooks guide"]);
      expect(resultStatus()).toBeEmptyDOMElement();
      expect(searchbox()).toHaveFocus();
    });

    it("D24: after a failed `react`, adding and removing a character resends `react` after 300 ms", async () => {
      let fail = true;
      const fetchMock = server({
        get: { "/bookmarks?search=react": () => (fail ? response(500, {}) : response(200, [A])) },
      });
      await renderList();
      await searchFor("react");
      expectFailedState("Request failed (500)");

      fail = false;
      type("reacts");
      advance(100);
      type("react");
      advance(299);
      expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=react"]);
      advance(1);
      expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=react", "/bookmarks?search=react"]);
      await flush();

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(titles()).toEqual(["React hooks guide"]);
      expect(resultStatus()).toHaveTextContent("1 result for “react”");
    });

    it("D24: after a failed `react`, Enter with the same text resends it at once", async () => {
      let fail = true;
      const fetchMock = server({
        get: { "/bookmarks?search=react": () => (fail ? response(500, {}) : response(200, [A])) },
      });
      await renderList();
      await searchFor("react");
      expectFailedState("Request failed (500)");

      fail = false;
      fireEvent.submit(screen.getByRole("search"));
      expect(searchGets(fetchMock)).toEqual(["/bookmarks?search=react", "/bookmarks?search=react"]);
      await flush();

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(titles()).toEqual(["React hooks guide"]);
      expect(searchbox()).toHaveFocus();
    });
  });

  it("AC31: no match shows the search empty state, the no-results status and no count", async () => {
    server();
    await renderList();
    await searchFor("zzz");

    expect(screen.getByText("No bookmarks match “zzz”.")).toBeInTheDocument();
    expect(screen.getByText("Try a different search, or clear it.")).toHaveClass("muted");
    expect(resultStatus()).toHaveTextContent(/^No results for “zzz”$/);
    expect(count()).toBeUndefined();
    expect(screen.queryByRole("list", { name: "Saved bookmarks" })).not.toBeInTheDocument();
  });

  it("AC32: with no bookmarks at all, a search shows the search empty state, not “No bookmarks yet.”", async () => {
    server({ get: { "/bookmarks": () => response(200, []) } });
    await renderList(null);
    await searchFor("zzz");

    expect(screen.getByText("No bookmarks match “zzz”.")).toBeInTheDocument();
    expect(screen.queryByText("No bookmarks yet.")).not.toBeInTheDocument();
    expect(document.querySelectorAll(".empty")).toHaveLength(1);
  });

  it("AC33: with tag `work` and Favorites only on, an empty search shows only the search empty state", async () => {
    server();
    await renderList();
    fireEvent.click(
      within(screen.getByRole("link", { name: "100% Rust" }).closest("li")!).getByRole("button", {
        name: "Filter by tag work",
      }),
    );
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Favorites only" }));
    await flush();
    expect(screen.getByText("No favorite bookmarks tagged “work”.")).toBeInTheDocument();

    searchbox().focus();
    await searchFor("zzz");

    expect(screen.getByText("No bookmarks match “zzz”.")).toBeInTheDocument();
    for (const text of OTHER_EMPTY_TEXTS) expect(screen.queryByText(text)).not.toBeInTheDocument();
    expect(document.querySelectorAll(".empty")).toHaveLength(1);
    expect(screen.getByRole("status", { name: "Tag filter" })).toHaveTextContent("Tag: work");
    expect(screen.getByRole("button", { name: "Clear filter" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Favorites only" })).toHaveAttribute("aria-pressed", "true");
  });

  it("AC44: two named status regions; Search results is mounted empty before any search and excludes Clear search", async () => {
    server();
    await renderList();

    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(2);
    const region = resultStatus();
    const tagRegion = screen.getByRole("status", { name: "Tag filter" });
    expect(statuses).toEqual(expect.arrayContaining([region, tagRegion]));
    expect(region).not.toBe(tagRegion);
    expect(region).toBeEmptyDOMElement();

    await searchFor("react");

    expect(resultStatus()).toBe(region);
    expect(region).toHaveTextContent("1 result for “react”");
    expect(clearSearchButton()).toBeInTheDocument();
    expect(region.contains(clearSearchButton())).toBe(false);
    expect(within(region).queryByRole("button")).toBeNull();
    expect(screen.getAllByRole("status")).toHaveLength(2);
  });

  describe("AC45: focus stays in the search input", () => {
    it("after results load", async () => {
      server();
      await renderList();
      await searchFor("react");
      expect(titles()).toEqual(["React hooks guide"]);
      expect(document.activeElement).toBe(searchbox());
    });

    it("after the search fails", async () => {
      server({ get: { "/bookmarks?search=react": () => response(500, {}) } });
      await renderList();
      await searchFor("react");
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(document.activeElement).toBe(searchbox());
    });

    it("after an empty result", async () => {
      server();
      await renderList();
      await searchFor("zzz");
      expect(screen.getByText("No bookmarks match “zzz”.")).toBeInTheDocument();
      expect(document.activeElement).toBe(searchbox());
    });
  });
});

describe("search with the other filters and changes while searching", () => {
  // Spec fixture, newest first: D (favorite, Reading), C (work, reading), B (Recipes, home), A (frontend).
  // Fixture URLs are https://example.com/<id>; no URL in these tests contains `read` (N4).
  const A = bookmark(1, "React hooks guide", ["frontend"]);
  const B = bookmark(2, "Pasta recipes", ["Recipes", "home"]);
  const C = bookmark(3, "100% Rust", ["work", "reading"]);
  const D = bookmark(4, "Weekend reading list", ["Reading"], { favorite: true });
  const ALL = ["Weekend reading list", "100% Rust", "Pasta recipes", "React hooks guide"];
  // Created while searching: "Reading tips" matches `read` by title only, "Tax forms" doesn't match at all.
  const TIPS_URL = "https://example.com/tips";
  const TAX_URL = "https://example.com/tax";
  const tips = (tags: string[] = []) => bookmark(9, "Reading tips", tags, { url: TIPS_URL });
  const tax = (tags: string[] = []) => bookmark(9, "Tax forms", tags, { url: TAX_URL });
  const lists: Record<string, Bookmark[]> = {
    "/bookmarks": [D, C, B, A],
    "/bookmarks?tag=work": [C],
    "/bookmarks?search=read": [D, C],
    "/bookmarks?search=rust": [C],
    "/bookmarks?tag=work&search=read": [C],
    "/bookmarks?tag=work&search=rust": [C],
    "/bookmarks?favorite=true&search=read": [D],
    "/bookmarks?tag=work&favorite=true&search=read": [],
  };

  type Reply = () => Promise<unknown>;
  // GET replies come from `get` (per URL) or the fixture lists; POST, PATCH and DELETE from their handlers.
  function server({
    get = {},
    post,
    patch,
    del,
  }: { get?: Record<string, Reply>; post?: Reply; patch?: Reply; del?: Reply } = {}) {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method;
      if (method === "POST" && post) return post();
      if (method === "PATCH" && patch) return patch();
      if (method === "DELETE" && del) return del();
      if (method) throw new Error(`Unexpected ${method} ${url}`);
      if (get[url]) return get[url]();
      if (lists[url]) return response(200, lists[url]);
      throw new Error(`Unexpected GET ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  // Replies with each list in turn, repeating the last one.
  const inTurn = (...replies: Bookmark[][]): Reply => {
    let call = 0;
    return () => response(200, replies[Math.min(call++, replies.length - 1)]);
  };

  const getUrls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([, init]) => !(init as RequestInit | undefined)?.method).map(([url]) => url);

  afterEach(() => {
    vi.useRealTimers();
  });

  const searchbox = () => screen.getByRole("searchbox", { name: "Search bookmarks" }) as HTMLInputElement;
  const clearSearchButton = () => screen.queryByRole("button", { name: "Clear search" });
  const resultStatus = () => screen.getByRole("status", { name: "Search results" });
  const tagStatus = () => screen.getByRole("status", { name: "Tag filter" });
  const favoritesOnly = () => screen.getByRole("button", { name: "Favorites only" });
  const titles = () =>
    within(screen.getByRole("list", { name: "Saved bookmarks" }))
      .getAllByRole("link")
      .map((a) => a.textContent);
  const tagButton = (title: string, tag: string) =>
    within(screen.getByRole("link", { name: title }).closest("li")!).getByRole("button", {
      name: `Filter by tag ${tag}`,
    });
  const type = (value: string) => fireEvent.change(searchbox(), { target: { value } });
  const advance = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  // Lets the mocked fetch chains (POST, json, then a possible refetch) settle.
  async function flush() {
    for (let i = 0; i < 10; i++) await act(async () => {});
  }

  // Renders and waits for the full list with real timers, then switches to fake timers.
  async function renderList() {
    render(<Bookmarks />);
    await screen.findByRole("link", { name: "React hooks guide" });
    vi.useFakeTimers();
  }

  async function searchFor(query: string) {
    type(query);
    advance(300);
    await flush();
  }

  async function create(url: string, title: string, tags?: string) {
    fillAndSubmit(url, title, tags);
    await flush();
  }

  it("AC47: clicking a tag while searching keeps the search and requests both", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("read");
    expect(titles()).toEqual(["Weekend reading list", "100% Rust"]);

    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read", "/bookmarks?tag=work&search=read"]);
    expect(titles()).toEqual(["100% Rust"]);
    expect(searchbox()).toHaveValue("read");
    expect(clearSearchButton()).toBeInTheDocument();
    expect(tagStatus()).toHaveTextContent("Tag: work");
    expect(resultStatus()).toHaveTextContent("1 result for “read”");
    expect(screen.getByRole("button", { name: "Clear filter" })).toHaveFocus();
  });

  it("AC48: Clear filter keeps the search and drops only the tag", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("read");
    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    await flush();

    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?search=read");
    expect(getUrls(fetchMock)).toHaveLength(4);
    expect(titles()).toEqual(["Weekend reading list", "100% Rust"]);
    expect(searchbox()).toHaveValue("read");
    expect(tagStatus()).toBeEmptyDOMElement();
  });

  it("AC49: Favorites only keeps the search, turning on and off", async () => {
    const fetchMock = server();
    await renderList();
    await searchFor("read");

    fireEvent.click(favoritesOnly());
    await flush();

    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?favorite=true&search=read");
    expect(titles()).toEqual(["Weekend reading list"]);
    expect(searchbox()).toHaveValue("read");
    expect(favoritesOnly()).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(favoritesOnly());
    await flush();

    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?search=read",
      "/bookmarks?favorite=true&search=read",
      "/bookmarks?search=read",
    ]);
    expect(titles()).toEqual(["Weekend reading list", "100% Rust"]);
    expect(searchbox()).toHaveValue("read");
    expect(favoritesOnly()).toHaveAttribute("aria-pressed", "false");
  });

  it("AC50: searching with a tag active sends both", async () => {
    const fetchMock = server();
    await renderList();
    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();

    await searchFor("rust");

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?tag=work", "/bookmarks?tag=work&search=rust"]);
    expect(titles()).toEqual(["100% Rust"]);
    expect(tagStatus()).toHaveTextContent("Tag: work");
  });

  it("AC51: Clear search keeps the tag and shows every bookmark with it", async () => {
    // A second `work` bookmark that doesn't match `read`, to show the tag list is no longer searched.
    const W = bookmark(5, "Weekly plan", ["work"]);
    const fetchMock = server({ get: { "/bookmarks?tag=work": () => response(200, [W, C]) } });
    await renderList();
    await searchFor("read");
    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();
    expect(titles()).toEqual(["100% Rust"]);

    fireEvent.click(clearSearchButton()!);
    await flush();

    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?search=read",
      "/bookmarks?tag=work&search=read",
      "/bookmarks?tag=work",
    ]);
    expect(titles()).toEqual(["Weekly plan", "100% Rust"]);
    expect(tagStatus()).toHaveTextContent("Tag: work");
    expect(searchbox()).toHaveValue("");
    expect(resultStatus()).toBeEmptyDOMElement();
  });

  it("AC52: starring while searching updates the row in place, keeps the search and sends no GET", async () => {
    const fetchMock = server({ patch: () => response(200, { ...C, favorite: true }) });
    await renderList();
    await searchFor("read");

    fireEvent.click(screen.getByRole("button", { name: "Favorite 100% Rust" }));
    await flush();

    expect(titles()).toEqual(["Weekend reading list", "100% Rust"]);
    expect(screen.getByRole("button", { name: "Favorite 100% Rust" })).toHaveAttribute("aria-pressed", "true");
    expect(searchbox()).toHaveValue("read");
    expect(resultStatus()).toHaveTextContent("2 results for “read”");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read"]);
  });

  it("AC52: unmarking while searching with Favorites only on removes it (favorites AC31) and keeps the search", async () => {
    const fetchMock = server({ patch: () => response(200, { ...D, favorite: false }) });
    await renderList();
    await searchFor("read");
    fireEvent.click(favoritesOnly());
    await flush();
    expect(titles()).toEqual(["Weekend reading list"]);

    fireEvent.click(screen.getByRole("button", { name: "Favorite Weekend reading list" }));
    await flush();

    expect(screen.queryByRole("list", { name: "Saved bookmarks" })).not.toBeInTheDocument();
    expect(screen.getByText("No bookmarks match “read”.")).toBeInTheDocument();
    expect(searchbox()).toHaveValue("read");
    expect(favoritesOnly()).toHaveAttribute("aria-pressed", "true");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read", "/bookmarks?favorite=true&search=read"]);
  });

  it("AC53: deleting the only match shows the search empty state and keeps the search (D14)", async () => {
    const fetchMock = server({
      get: { "/bookmarks?search=read": () => response(200, [C]) },
      del: () => response(204, undefined),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderList();
    await searchFor("read");
    expect(titles()).toEqual(["100% Rust"]);

    fireEvent.click(screen.getByRole("button", { name: "Delete 100% Rust" }));
    await flush();

    expect(screen.getByText("No bookmarks match “read”.")).toBeInTheDocument();
    expect(screen.queryByText("No bookmarks yet.")).not.toBeInTheDocument();
    expect(searchbox()).toHaveValue("read");
    expect(clearSearchButton()).toBeInTheDocument();
    expect(resultStatus()).toHaveTextContent("No results for “read”");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read"]);
  });

  it("AC54: a new bookmark matching the search goes to the top and the search stays, without a refetch", async () => {
    const fetchMock = server({ post: () => response(201, tips()) });
    await renderList();
    await searchFor("read");

    await create(TIPS_URL, "Reading tips");

    expect(titles()).toEqual(["Reading tips", "Weekend reading list", "100% Rust"]);
    expect(searchbox()).toHaveValue("read");
    expect(clearSearchButton()).toBeInTheDocument();
    expect(resultStatus()).toHaveTextContent("3 results for “read”");
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read"]);
    expect(screen.getByLabelText("Title")).toHaveValue("");
  });

  it("AC55: a new bookmark not matching the search clears it and reloads the full list", async () => {
    const T = tax();
    const fetchMock = server({
      get: { "/bookmarks": inTurn([D, C, B, A], [T, D, C, B, A]) },
      post: () => response(201, T),
    });
    await renderList();
    await searchFor("read");

    await create(TAX_URL, "Tax forms");

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read", "/bookmarks"]);
    expect(titles()).toEqual(["Tax forms", ...ALL]);
    expect(searchbox()).toHaveValue("");
    expect(clearSearchButton()).not.toBeInTheDocument();
    expect(resultStatus()).toBeEmptyDOMElement();
    advance(1000);
    expect(getUrls(fetchMock)).toHaveLength(3);
  });

  it("AC56: with search, tag and Favorites only on, a matching bookmark with the tag keeps search and tag", async () => {
    const R = tips(["work"]);
    const fetchMock = server({
      get: { "/bookmarks?tag=work&search=read": inTurn([C], [R, C]) },
      post: () => response(201, R),
    });
    await renderList();
    await searchFor("read");
    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();
    fireEvent.click(favoritesOnly());
    await flush();
    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?tag=work&favorite=true&search=read");

    await create(TIPS_URL, "Reading tips", "work");

    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?search=read",
      "/bookmarks?tag=work&search=read",
      "/bookmarks?tag=work&favorite=true&search=read",
      "/bookmarks?tag=work&search=read",
    ]);
    expect(favoritesOnly()).toHaveAttribute("aria-pressed", "false");
    expect(tagStatus()).toHaveTextContent("Tag: work");
    expect(searchbox()).toHaveValue("read");
    expect(titles()).toEqual(["Reading tips", "100% Rust"]);
  });

  it("AC57: with search and tag on, a bookmark matching neither clears both and reloads the full list", async () => {
    const T = tax(["home"]);
    const fetchMock = server({
      get: { "/bookmarks": inTurn([D, C, B, A], [T, D, C, B, A]) },
      post: () => response(201, T),
    });
    await renderList();
    await searchFor("read");
    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();

    await create(TAX_URL, "Tax forms", "home");

    expect(getUrls(fetchMock)).toEqual([
      "/bookmarks",
      "/bookmarks?search=read",
      "/bookmarks?tag=work&search=read",
      "/bookmarks",
    ]);
    expect(searchbox()).toHaveValue("");
    expect(clearSearchButton()).not.toBeInTheDocument();
    expect(screen.queryByText(/Tag:/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filter" })).not.toBeInTheDocument();
    expect(titles()).toEqual(["Tax forms", ...ALL]);
  });

  it("D22: with search and tag on, a matching bookmark without the tag keeps the search and clears the tag", async () => {
    const R = tips();
    const fetchMock = server({
      get: { "/bookmarks?search=read": inTurn([D, C], [R, D, C]) },
      post: () => response(201, R),
    });
    await renderList();
    await searchFor("read");
    fireEvent.click(tagButton("100% Rust", "work"));
    await flush();

    await create(TIPS_URL, "Reading tips");

    expect(getUrls(fetchMock).at(-1)).toBe("/bookmarks?search=read");
    expect(getUrls(fetchMock)).toHaveLength(4);
    expect(searchbox()).toHaveValue("read");
    expect(tagStatus()).toBeEmptyDOMElement();
    expect(titles()).toEqual(["Reading tips", "Weekend reading list", "100% Rust"]);
  });

  it("D25: a create while the pause is pending cancels it and uses the current input for D22", async () => {
    const T = tax();
    const fetchMock = server({
      get: { "/bookmarks?search=tax": () => response(200, [T]) },
      post: () => response(201, T),
    });
    await renderList();
    await searchFor("read");

    type("tax");
    advance(100);
    await create(TAX_URL, "Tax forms");

    // Refetched at once, before the pause would have ended: `tax` matches, so it stays, and it differs
    // from the shown `read` list.
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read", "/bookmarks?search=tax"]);
    advance(1000);
    await flush();
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read", "/bookmarks?search=tax"]);
    expect(searchbox()).toHaveValue("tax");
    expect(titles()).toEqual(["Tax forms"]);
    expect(resultStatus()).toHaveTextContent("1 result for “tax”");
  });

  it("D25: the cancelled pause does not retry a failed refetch after a create", async () => {
    // If the create did not cancel the pending `tax` debounce, it would fire after the failed refetch and
    // resend `tax` (D24 retries a failed load), giving two requests.
    const T = tax();
    const fetchMock = server({
      get: { "/bookmarks?search=tax": () => Promise.reject(new Error("Network down")) },
      post: () => response(201, T),
    });
    await renderList();
    await searchFor("read");

    type("tax");
    advance(100);
    await create(TAX_URL, "Tax forms");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");
    advance(1000);
    await flush();

    expect(getUrls(fetchMock).filter((u) => u === "/bookmarks?search=tax")).toHaveLength(1);
  });

  it("D25: a pending query that the new bookmark doesn't match is cleared, and the pause sends nothing", async () => {
    const T = tax();
    const fetchMock = server({
      get: { "/bookmarks": inTurn([D, C, B, A], [T, D, C, B, A]) },
      post: () => response(201, T),
    });
    await renderList();
    await searchFor("read");

    type("rust");
    await create(TAX_URL, "Tax forms");
    advance(1000);
    await flush();

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read", "/bookmarks"]);
    expect(searchbox()).toHaveValue("");
    expect(titles()).toEqual(["Tax forms", ...ALL]);
  });

  it("D26: the match is checked on the bookmark the server returned, not on the typed title", async () => {
    // The server's title matches `read`; the typed one doesn't.
    const returned = bookmark(9, "Reading tips", [], { url: TAX_URL });
    const fetchMock = server({ post: () => response(201, returned) });
    await renderList();
    await searchFor("read");

    await create(TAX_URL, "Tax forms");

    expect(searchbox()).toHaveValue("read");
    expect(clearSearchButton()).toBeInTheDocument();
    expect(titles()).toEqual(["Reading tips", "Weekend reading list", "100% Rust"]);
    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read"]);
  });

  it("D22: a create while the search list is still loading refetches with the cleared search", async () => {
    const T = tax();
    const fetchMock = server({
      get: {
        "/bookmarks": inTurn([D, C, B, A], [T, D, C, B, A]),
        "/bookmarks?search=read": () => new Promise(() => {}),
      },
      post: () => response(201, T),
    });
    await renderList();
    await searchFor("read");
    expect(screen.getByText("Loading bookmarks…")).toBeInTheDocument();

    await create(TAX_URL, "Tax forms");

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read", "/bookmarks"]);
    expect(searchbox()).toHaveValue("");
    expect(titles()).toEqual(["Tax forms", ...ALL]);
  });

  it("D22: a matching create after the search failed refetches with the search", async () => {
    const R = tips();
    const fetchMock = server({
      get: {
        "/bookmarks?search=read": (() => {
          let call = 0;
          return () => (++call === 1 ? Promise.reject(new Error("Network down")) : response(200, [R, D, C]));
        })(),
      },
      post: () => response(201, R),
    });
    await renderList();
    await searchFor("read");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load bookmarks: Network down");

    await create(TIPS_URL, "Reading tips");

    expect(getUrls(fetchMock)).toEqual(["/bookmarks", "/bookmarks?search=read", "/bookmarks?search=read"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(searchbox()).toHaveValue("read");
    expect(titles()).toEqual(["Reading tips", "Weekend reading list", "100% Rust"]);
  });
});
