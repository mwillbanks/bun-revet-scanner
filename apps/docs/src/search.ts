export interface SearchPage {
  title: string;
  url: string;
  text: string;
}

export function searchPages(
  pages: readonly SearchPage[],
  query: string,
): SearchPage[] {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return pages
    .map((page) => {
      const title = page.title.toLocaleLowerCase();
      const text = page.text.toLocaleLowerCase();
      const score = terms.reduce(
        (total, term) =>
          total +
          (title.includes(term) ? 10 : 0) +
          (text.includes(term) ? 1 : 0),
        0,
      );
      const matches = terms.every(
        (term) => title.includes(term) || text.includes(term),
      );
      return { page, score: matches ? score : 0 };
    })
    .filter((result) => result.score > 0)
    .sort(
      (a, b) => b.score - a.score || a.page.title.localeCompare(b.page.title),
    )
    .slice(0, 12)
    .map((result) => result.page);
}
