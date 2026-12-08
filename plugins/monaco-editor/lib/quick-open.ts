function subsequenceSpan(haystack: string, needle: string): number | null {
  let start = -1;
  let position = 0;
  for (const character of needle) {
    const found = haystack.indexOf(character, position);
    if (found === -1) return null;
    if (start === -1) start = found;
    position = found + 1;
  }
  return position - start;
}

export function rankPaths(
  paths: readonly string[],
  query: string,
  limit: number,
): string[] {
  const needle = query.toLowerCase().replace(/\s+/g, "");
  if (needle === "") return paths.slice(0, limit);
  const scored: { path: string; score: number }[] = [];
  for (const path of paths) {
    const lower = path.toLowerCase();
    const name = lower.slice(lower.lastIndexOf("/") + 1);
    const nameSpan = subsequenceSpan(name, needle);
    const pathSpan = nameSpan === null ? subsequenceSpan(lower, needle) : null;
    if (nameSpan === null && pathSpan === null) continue;
    const score =
      nameSpan !== null
        ? (name.startsWith(needle) ? 0 : name.includes(needle) ? 1000 : 2000) +
          nameSpan
        : 10000 + (pathSpan ?? 0);
    scored.push({ path, score: score + path.length / 1000 });
  }
  scored.sort((left, right) => left.score - right.score);
  return scored.slice(0, limit).map((entry) => entry.path);
}
