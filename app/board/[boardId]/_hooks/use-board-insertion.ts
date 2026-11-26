import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";

import { useBoardRuntime } from "@/lib/collaboration/react";

export function useBoardInsertion() {
  const runtime = useBoardRuntime();
  const pending = useRef(new Set<AbortController>());
  useEffect(() => {
    const operations = pending.current;
    const abort = () => { operations.forEach((controller) => controller.abort()); operations.clear(); };
    let writable = runtime.board.canEdit;
    const unsubscribe = runtime.subscribeState(() => {
      const next = runtime.board.canEdit;
      const lost = writable && !next;
      writable = next;
      if (lost) abort();
    });
    return () => { unsubscribe(); abort(); };
  }, [runtime]);

  return useCallback(async (operation: (signal: AbortSignal) => Promise<string[]>, fallback: string) => {
    if (!runtime.board.canEdit) return [];
    const controller = new AbortController();
    pending.current.add(controller);
    try {
      const ids = await operation(controller.signal);
      if (controller.signal.aborted) return [];
      if (ids.length) runtime.updatePresence({ selection: ids });
      return ids;
    } catch (error) {
      if (!controller.signal.aborted) toast.error(error instanceof Error ? error.message : fallback);
      controller.abort();
      return [];
    } finally { pending.current.delete(controller); }
  }, [runtime]);
}
