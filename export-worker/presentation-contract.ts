import {
  MAX_PRESENTATION_SLIDES, PDF_PRESENTATION_TYPE, PPTX_PRESENTATION_TYPE,
  type PresentationFileType,
} from "../lib/board/presentations";

export const PRESENTATION_RESULT_TYPE = "application/octet-stream";
export const MAX_SLIDE_IMAGE_EDGE = 1600;
export const MAX_SLIDE_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_PRESENTATION_IMAGE_BYTES = 32 * 1024 * 1024;
export const MAX_PRESENTATION_RESULT_BYTES = MAX_PRESENTATION_IMAGE_BYTES + 4 * MAX_PRESENTATION_SLIDES;

export function isPresentationFileType(value: unknown): value is PresentationFileType {
  return value === PDF_PRESENTATION_TYPE || value === PPTX_PRESENTATION_TYPE;
}

// The private worker response is a sequence of length-prefixed WebP images in slide order.
export function packPresentationSlides(slides: readonly Buffer[]): Buffer {
  return Buffer.concat(slides.flatMap((slide) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(slide.length);
    return [length, slide];
  }));
}

export function unpackPresentationSlides(bytes: Buffer): Buffer[] | null {
  if (bytes.length > MAX_PRESENTATION_RESULT_BYTES) return null;
  const slides: Buffer[] = [];
  let payloadBytes = 0;
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 4 > bytes.length || slides.length >= MAX_PRESENTATION_SLIDES) return null;
    const length = bytes.readUInt32BE(offset);
    offset += 4;
    payloadBytes += length;
    if (length < 12 || length > MAX_SLIDE_IMAGE_BYTES || offset + length > bytes.length ||
        payloadBytes > MAX_PRESENTATION_IMAGE_BYTES) return null;
    const slide = bytes.subarray(offset, offset + length);
    if (slide.toString("latin1", 0, 4) !== "RIFF" || slide.toString("latin1", 8, 12) !== "WEBP" ||
        slide.readUInt32LE(4) + 8 !== length) return null;
    slides.push(slide);
    offset += length;
  }
  return slides.length ? slides : null;
}
