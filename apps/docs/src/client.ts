import { searchPages, type SearchPage } from "./search.ts";

const input = document.querySelector<HTMLInputElement>("#search");
const results = document.querySelector<HTMLUListElement>("#search-results");
const status = document.querySelector<HTMLElement>("#search-status");
const base = document.documentElement.dataset.base ?? "/";
let index: Promise<SearchPage[]> | undefined;

input?.addEventListener("input", async () => {
  if (!results || !status) return;
  const query = input.value;
  results.replaceChildren();
  if (!query.trim()) {
    status.textContent = "";
    return;
  }
  try {
    index ??= fetch(`${base}search.json`).then(async (response) => {
      if (!response.ok) throw new Error("Search unavailable");
      return (await response.json()) as SearchPage[];
    });
    const pages = await index;
    if (input.value !== query) return;
    const matches = searchPages(pages, query);
    for (const page of matches) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = page.url;
      link.textContent = page.title;
      item.append(link);
      results.append(item);
    }
    status.textContent = matches.length
      ? `${matches.length} results`
      : "No matching pages";
  } catch {
    index = undefined;
    if (input.value === query)
      status.textContent = "Search is unavailable. Use the navigation.";
  }
});
