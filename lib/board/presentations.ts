export const PDF_PRESENTATION_TYPE = "application/pdf";
export const PPTX_PRESENTATION_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const MAX_PRESENTATION_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PRESENTATION_SLIDES = 60;
export const MAX_PRESENTATION_TITLE_LENGTH = 200;

export type PresentationFileType = typeof PDF_PRESENTATION_TYPE | typeof PPTX_PRESENTATION_TYPE;

export function presentationFileType(filename: string, mimeType?: string): PresentationFileType | null {
  const name = filename.toLowerCase();
  if (name.endsWith(".pdf")) return PDF_PRESENTATION_TYPE;
  if (name.endsWith(".pptx")) return PPTX_PRESENTATION_TYPE;
  return mimeType === PDF_PRESENTATION_TYPE || mimeType === PPTX_PRESENTATION_TYPE ? mimeType : null;
}
