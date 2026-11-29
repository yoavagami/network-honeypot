import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Cursor paging for long lists (visits, test runs): loads the first page, then appends the next on
 * loadMore(). `fetchPage(before)` returns one page; `cursorOf(lastRow)` gives the next `before`.
 * A page shorter than `pageSize` means there's nothing more. Changing `deps` starts over.
 */
export function usePaged<T>(fetchPage: (before?: string) => Promise<T[]>, cursorOf: (row: T) => string, pageSize: number, deps: unknown[]) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const gen = useRef(0);

  const load = useCallback(async (before: string | undefined, append: boolean) => {
    const my = ++gen.current;
    setLoading(true); setError(null);
    try {
      const page = await fetchPage(before);
      if (my !== gen.current) return;
      setRows((prev) => (append && prev ? [...prev, ...page] : page));
      setHasMore(page.length >= pageSize);
    } catch (e: any) {
      if (my === gen.current) setError(String(e?.message ?? e));
    } finally {
      if (my === gen.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => { setRows(null); void load(undefined, false); }, [load]);
  const loadMore = () => { if (rows?.length && !loading) void load(cursorOf(rows[rows.length - 1]!), true); };
  const reload = () => void load(undefined, false);
  return { rows, error, loading, hasMore, loadMore, reload };
}

/** "Load more" footer for a paged list. */
export function moreLabel(count: number, loading: boolean) {
  return loading ? "Loading…" : `Load more (showing ${count})`;
}
