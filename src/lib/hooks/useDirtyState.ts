import { useCallback, useEffect, useMemo, useState } from "react";

/** Tracks an editable draft against the last saved snapshot. */
export function useDirtyState<T>(saved: T) {
  const [draft, setDraft] = useState<T>(saved);
  const [baseline, setBaseline] = useState<T>(saved);

  useEffect(() => {
    setDraft(saved);
    setBaseline(saved);
  }, [saved]);

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(baseline),
    [draft, baseline],
  );

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const reset = useCallback(() => setDraft(baseline), [baseline]);
  const markSaved = useCallback((next: T) => {
    setDraft(next);
    setBaseline(next);
  }, []);

  return { draft, setDraft, dirty, reset, markSaved };
}
