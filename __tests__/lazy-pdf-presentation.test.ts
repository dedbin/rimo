// @vitest-environment node
import { randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";

import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createPdfWorker } from "../export-worker/http";
import { runPresentationTool } from "../export-worker/presentation-tools";
import { MAX_PDF_PRESENTATION_BYTES, MAX_PDF_PRESENTATION_PAGES, PDF_PRESENTATION_TYPE } from "../lib/board/presentations";

vi.mock("../export-worker/presentation-tools", () => ({ runPresentationTool: vi.fn() }));

const runTool = vi.mocked(runPresentationTool);
const source = Buffer.from("%PDF-1.7\n% Test document for the mocked Poppler commands.\n");

function pagesRendered(): [string | undefined, string | undefined][] {
  return runTool.mock.calls.filter(([, args]) => args.includes("-singlefile")).map(([, args]) => [
    args[args.indexOf("-f") + 1], args[args.indexOf("-l") + 1],
  ]);
}

describe("on-demand PDF worker routes", () => {
  const token = randomBytes(32).toString("base64url");
  const server = createPdfWorker(token);
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": PDF_PRESENTATION_TYPE };
  let origin: string;

  beforeAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => runTool.mockReset());

  function post(route: string, body = source): Promise<Response> {
    return fetch(`${origin}${route}`, {
      method: "POST", headers, body: new Uint8Array(body), signal: AbortSignal.timeout(4_000),
    });
  }

  it("opens a 157-page document with one raster and renders the last page only on request", async () => {
    const firstRaster = await sharp({ create: { width: 3, height: 2, channels: 3, background: "red" } }).png().toBuffer();
    const lastRaster = await sharp({ create: { width: 2, height: 3, channels: 3, background: "blue" } }).png().toBuffer();
    runTool.mockImplementationOnce(async (_command, args) => {
      expect(await readFile(args.at(-1)!)).toEqual(source);
      return Buffer.from("Pages:           157\n");
    }).mockResolvedValueOnce(firstRaster).mockResolvedValueOnce(lastRaster);

    const opened = await post("/open-presentation-pdf");
    expect(opened.status).toBe(200);
    expect(opened.headers.get("content-type")).toBe("image/webp");
    expect(opened.headers.get("x-pdf-page-count")).toBe("157");
    const first = await sharp(Buffer.from(await opened.arrayBuffer())).metadata();
    expect(first).toMatchObject({ format: "webp", width: 3, height: 2 });
    expect(runTool).toHaveBeenCalledTimes(2);
    expect(pagesRendered()).toEqual([["1", "1"]]);

    const next = await post("/presentation-pdf-page?page=157");
    expect(next.status).toBe(200);
    expect(next.headers.get("content-type")).toBe("image/webp");
    const last = await sharp(Buffer.from(await next.arrayBuffer())).metadata();
    expect(last).toMatchObject({ format: "webp", width: 2, height: 3 });
    expect(runTool).toHaveBeenCalledTimes(3);
    expect(pagesRendered()).toEqual([["1", "1"], ["157", "157"]]);
  });

  it("inspects PDF metadata up to the page limit without rasterizing it", async () => {
    runTool.mockResolvedValueOnce(Buffer.from(`Pages: ${MAX_PDF_PRESENTATION_PAGES}\n`));

    const result = await post("/inspect-presentation-pdf");

    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ pageCount: MAX_PDF_PRESENTATION_PAGES });
    expect(runTool).toHaveBeenCalledOnce();
    expect(pagesRendered()).toEqual([]);
  });

  it.each(["/open-presentation-pdf", "/inspect-presentation-pdf"])(
    "rejects a source above the page limit on %s before running the rasterizer", async (route) => {
      runTool.mockResolvedValueOnce(Buffer.from(`Pages: ${MAX_PDF_PRESENTATION_PAGES + 1}\n`));

      const result = await post(route);

      expect(result.status).toBe(413);
      await result.arrayBuffer();
      expect(runTool).toHaveBeenCalledOnce();
      expect(pagesRendered()).toEqual([]);
    },
  );

  it("rejects invalid page numbers and non-PDF bytes before invoking Poppler", async () => {
    for (const query of ["", "?page=0", "?page=-1", "?page=01", "?page=1.0", "?page=1e2", "?page=1&page=2", `?page=${MAX_PDF_PRESENTATION_PAGES + 1}`]) {
      const result = await post(`/presentation-pdf-page${query}`);
      expect(result.status).toBeGreaterThanOrEqual(400);
      expect(result.status).toBeLessThan(500);
      await result.arrayBuffer();
    }

    const invalidSource = await post("/open-presentation-pdf", Buffer.from("not a PDF"));
    expect(invalidSource.status).toBe(400);
    await invalidSource.arrayBuffer();
    expect(runTool).not.toHaveBeenCalled();
  });

  it("requires the internal credential and correct content type", async () => {
    const url = `${origin}/open-presentation-pdf`;
    const unauthorized = await fetch(url, { method: "POST", body: new Uint8Array(source) });
    expect(unauthorized.status).toBe(401);
    await unauthorized.arrayBuffer();
    const incorrectType = await fetch(url, {
      method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: new Uint8Array(source),
    });
    expect(incorrectType.status).toBe(415);
    await incorrectType.arrayBuffer();
    expect(runTool).not.toHaveBeenCalled();
  });

  it("rejects an oversized declared upload before waiting for its body", async () => {
    const status = Promise.withResolvers<number>();
    const connection = request(`${origin}/open-presentation-pdf`, {
      method: "POST", headers: { ...headers, "Content-Length": MAX_PDF_PRESENTATION_BYTES + 1 },
      signal: AbortSignal.timeout(4_000),
    }, (response) => {
      response.resume();
      status.resolve(response.statusCode ?? 0);
    });
    connection.on("error", status.reject);
    connection.write(source);
    try { await expect(status.promise).resolves.toBe(413); }
    finally { connection.destroy(); }
    expect(runTool).not.toHaveBeenCalled();
  });

  it("accepts a source at the increased upload limit", async () => {
    const largeSource = Buffer.alloc(MAX_PDF_PRESENTATION_BYTES, 0x20);
    source.copy(largeSource);
    runTool.mockImplementationOnce(async (_command, args) => {
      expect((await stat(args.at(-1)!)).size).toBe(MAX_PDF_PRESENTATION_BYTES);
      return Buffer.from("Pages: 157\n");
    });

    const result = await post("/inspect-presentation-pdf", largeSource);

    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ pageCount: 157 });
    expect(runTool).toHaveBeenCalledOnce();
  });
});
