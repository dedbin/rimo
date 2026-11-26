// @vitest-environment node
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZipFile } from "yazl";

import { convertPresentation } from "../export-worker/presentation";
import { packPresentationSlides, unpackPresentationSlides } from "../export-worker/presentation-contract";
import { validatePowerPoint } from "../export-worker/presentation-powerpoint";
import { runPresentationTool } from "../export-worker/presentation-tools";
import { MAX_PRESENTATION_SLIDES, PDF_PRESENTATION_TYPE } from "../lib/board/presentations";

vi.mock("../export-worker/presentation-tools", () => ({ runPresentationTool: vi.fn() }));
const runTool = vi.mocked(runPresentationTool);

async function pptx(relationships: string): Promise<Buffer> {
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from('<Types><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>'), "[Content_Types].xml");
  zip.addBuffer(Buffer.from(relationships), "_rels/.rels");
  zip.addBuffer(Buffer.from("<presentation/>"), "ppt/presentation.xml");
  zip.end();
  const chunks: Buffer[] = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

beforeEach(() => runTool.mockReset());

describe("presentation conversion", () => {
  it("renders PDF pages in order using bounded individual rasters", async () => {
    const red = await sharp({ create: { width: 2, height: 1, channels: 3, background: "red" } }).png().toBuffer();
    const blue = await sharp({ create: { width: 1, height: 2, channels: 3, background: "blue" } }).png().toBuffer();
    runTool.mockResolvedValueOnce(Buffer.from("Pages:   2\n")).mockResolvedValueOnce(red).mockResolvedValueOnce(blue);
    const slides = await convertPresentation(Buffer.from("%PDF-1.7"), PDF_PRESENTATION_TYPE, new AbortController().signal);

    expect(runTool.mock.calls.slice(1).map(([, args]) => args.slice(0, 7))).toEqual([
      ["-f", "1", "-l", "1", "-singlefile", "-scale-to", "1600"],
      ["-f", "2", "-l", "2", "-singlefile", "-scale-to", "1600"],
    ]);
    const parsed = unpackPresentationSlides(packPresentationSlides(slides));
    expect(parsed).toEqual(slides);
    expect((await sharp(parsed![0]).metadata()).width).toBe(2);
    expect((await sharp(parsed![1]).metadata()).height).toBe(2);
    expect(unpackPresentationSlides(packPresentationSlides(slides).subarray(0, -1))).toBeNull();
    expect(unpackPresentationSlides(packPresentationSlides(Array.from({ length: MAX_PRESENTATION_SLIDES + 1 }, () => slides[0])))).toBeNull();
  });

  it("checks the page limit before starting any raster work", async () => {
    runTool.mockResolvedValueOnce(Buffer.from(`Pages: ${MAX_PRESENTATION_SLIDES + 1}\n`));
    await expect(convertPresentation(Buffer.from("%PDF-1.7"), PDF_PRESENTATION_TYPE, new AbortController().signal))
      .rejects.toMatchObject({ status: 413, code: "TOO_MANY_SLIDES" });
    expect(runTool).toHaveBeenCalledOnce();
  });

  it("rejects external and entity-encoded PowerPoint links before LibreOffice can read them", async () => {
    const signal = new AbortController().signal;
    await expect(validatePowerPoint(await pptx('<Relationships><Relationship Target="ppt/presentation.xml"/></Relationships>'), signal))
      .resolves.toBeUndefined();
    for (const relationship of [
      '<Relationship Target="https://example.test/example" TargetMode="External"/>',
      '<Relationship Target="&#102;ile:///example" TargetMode="&#69;xternal"/>',
    ]) {
      await expect(validatePowerPoint(await pptx(`<Relationships>${relationship}</Relationships>`), signal))
        .rejects.toMatchObject({ status: 400, code: "EXTERNAL_PRESENTATION_LINKS" });
    }
  });
});
