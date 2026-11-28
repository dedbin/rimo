import { HttpError } from "./http-error";

export interface RenderedPdfPage {
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

interface PendingPage {
  readonly controller: AbortController;
  readonly result: Promise<RenderedPdfPage>;
  waiters: number;
}

export class PdfPageCache {
  private readonly ready = new Map<string, RenderedPdfPage>();
  private readonly pending = new Map<string, PendingPage>();
  private bytes = 0;

  constructor(private readonly maxBytes = 16 * 1024 * 1024, private readonly maxEntries = 128, private readonly maxPending = 3) {}

  put(key: string, page: RenderedPdfPage): void {
    if (page.bytes.length > this.maxBytes || this.maxEntries < 1) return;
    const previous = this.ready.get(key);
    if (previous) {
      this.ready.delete(key);
      this.bytes -= previous.bytes.length;
    }
    this.ready.set(key, page);
    this.bytes += page.bytes.length;
    for (const [oldest, entry] of this.ready) {
      if (this.ready.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.ready.delete(oldest);
      this.bytes -= entry.bytes.length;
    }
  }

  async get(key: string, signal: AbortSignal, render: (signal: AbortSignal) => Promise<RenderedPdfPage>): Promise<RenderedPdfPage> {
    signal.throwIfAborted();
    const cached = this.ready.get(key);
    if (cached) {
      this.put(key, cached);
      return cached;
    }
    let page = this.pending.get(key);
    if (page?.controller.signal.aborted) {
      await this.wait(page, signal).catch(() => undefined);
      return this.get(key, signal, render);
    }
    if (!page) {
      if (this.pending.size >= this.maxPending) throw new HttpError(429, "PDF_PAGES_BUSY", "Сервер готовит другие страницы. Повторите попытку.");
      const controller = new AbortController();
      const result = Promise.resolve().then(() => render(controller.signal)).then((rendered) => {
        this.put(key, rendered);
        return rendered;
      }).finally(() => { this.pending.delete(key); });
      page = { controller, result, waiters: 0 };
      this.pending.set(key, page);
    }
    return this.wait(page, signal);
  }

  private async wait(page: PendingPage, signal: AbortSignal): Promise<RenderedPdfPage> {
    page.waiters += 1;
    let abort = (): void => {};
    try {
      return await new Promise<RenderedPdfPage>((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        page.result.then(resolve, reject);
        if (signal.aborted) abort();
      });
    } finally {
      signal.removeEventListener("abort", abort);
      page.waiters -= 1;
      if (page.waiters === 0 && signal.aborted) page.controller.abort(signal.reason);
    }
  }
}
