// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { PdfPageCache } from "../server/pdf-page-cache";

function image(value: string): { bytes: Buffer; width: number; height: number } {
  return { bytes: Buffer.from(value), width: 1, height: 1 };
}

describe("PDF page cache", () => {
  it("shares a cold render between viewers and reuses it when the page is revisited", async () => {
    const cache = new PdfPageCache();
    const firstClient = new AbortController();
    const secondClient = new AbortController();
    const page = image("page 157");
    const finish = Promise.withResolvers<typeof page>();
    const render = vi.fn(() => finish.promise);

    const first = cache.get("pdf:157", firstClient.signal, render);
    const second = cache.get("pdf:157", secondClient.signal, render);
    finish.resolve(page);

    await expect(Promise.all([first, second])).resolves.toEqual([page, page]);
    await expect(cache.get("pdf:157", secondClient.signal, render)).resolves.toEqual(page);
    expect(render).toHaveBeenCalledOnce();
  });

  it("lets one client leave while another continues to wait for their shared page", async () => {
    const cache = new PdfPageCache();
    const firstClient = new AbortController();
    const secondClient = new AbortController();
    const page = image("current page");
    const started = Promise.withResolvers<AbortSignal>();
    const finish = Promise.withResolvers<typeof page>();
    const render = vi.fn((signal: AbortSignal) => {
      started.resolve(signal);
      return finish.promise;
    });

    const first = cache.get("pdf:2", firstClient.signal, render);
    const second = cache.get("pdf:2", secondClient.signal, render);
    const sharedSignal = await started.promise;
    const reason = new Error("viewer navigated away");
    const rejection = expect(first).rejects.toBe(reason);
    firstClient.abort(reason);

    await rejection;
    expect(sharedSignal.aborted).toBe(false);
    finish.resolve(page);
    await expect(second).resolves.toEqual(page);
    expect(render).toHaveBeenCalledOnce();
  });

  it("drops a rejected render and lets a fresh request retry the page", async () => {
    const cache = new PdfPageCache();
    const signal = new AbortController().signal;
    const page = image("page 3");
    const render = vi.fn<(_signal: AbortSignal) => Promise<typeof page>>()
      .mockRejectedValueOnce(new Error("conversion failed"))
      .mockResolvedValueOnce(page);

    await expect(cache.get("pdf:3", signal, render)).rejects.toThrow("conversion failed");
    await expect(cache.get("pdf:3", signal, render)).resolves.toEqual(page);
    await expect(cache.get("pdf:3", signal, render)).resolves.toEqual(page);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("cancels an abandoned render and starts fresh after it releases its slot", async () => {
    const cache = new PdfPageCache(100, 10, 1);
    const client = new AbortController();
    const page = image("reopened page");
    const started = Promise.withResolvers<AbortSignal>();
    const finish = Promise.withResolvers<typeof page>();
    const abandoned = vi.fn((signal: AbortSignal) => {
      started.resolve(signal);
      return finish.promise;
    });

    const old = cache.get("pdf:3", client.signal, abandoned);
    const renderSignal = await started.promise;
    const reason = new Error("last viewer left");
    const rejection = expect(old).rejects.toBe(reason);
    client.abort(reason);
    await rejection;
    expect(renderSignal.aborted).toBe(true);

    const render = vi.fn(async () => page);
    const reopened = cache.get("pdf:3", new AbortController().signal, render);
    finish.reject(reason);
    await expect(reopened).resolves.toEqual(page);
    expect(render).toHaveBeenCalledOnce();
  });

  it.each([[6, 10], [100, 2]])("evicts the least recent page with byte and entry limits %i, %i", async (maxBytes, maxEntries) => {
    const cache = new PdfPageCache(maxBytes, maxEntries);
    const signal = new AbortController().signal;
    const first = image("111");
    const second = image("222");
    const third = image("333");
    const render = vi.fn(async () => second);

    cache.put("pdf:1", first);
    cache.put("pdf:2", second);
    await expect(cache.get("pdf:1", signal, render)).resolves.toEqual(first);
    cache.put("pdf:3", third);

    await expect(cache.get("pdf:1", signal, render)).resolves.toEqual(first);
    await expect(cache.get("pdf:3", signal, render)).resolves.toEqual(third);
    expect(render).not.toHaveBeenCalled();
    await expect(cache.get("pdf:2", signal, render)).resolves.toEqual(second);
    expect(render).toHaveBeenCalledOnce();
  });

  it("bounds cold work and still accepts a second viewer of a page already queued", async () => {
    const cache = new PdfPageCache(100, 10, 1);
    const signal = new AbortController().signal;
    const page = image("page 4");
    const finish = Promise.withResolvers<typeof page>();
    const current = vi.fn(() => finish.promise);
    const other = vi.fn(async () => image("page 5"));
    const first = cache.get("pdf:4", signal, current);
    const joined = cache.get("pdf:4", signal, current);

    try {
      await expect(cache.get("pdf:5", signal, other)).rejects.toMatchObject({ status: 429 });
      expect(other).not.toHaveBeenCalled();
    } finally { finish.resolve(page); }

    await expect(Promise.all([first, joined])).resolves.toEqual([page, page]);
    await expect(cache.get("pdf:5", signal, other)).resolves.toEqual(image("page 5"));
    expect(current).toHaveBeenCalledOnce();
    expect(other).toHaveBeenCalledOnce();
  });
});
