import { isPresentationFileType } from "@/export-worker/presentation-contract";
import { PDF_PRESENTATION_TYPE, presentationFileMaxBytes } from "@/lib/board/presentations";
import { requireBoardAccess } from "@/server/access";
import { withAssetUpload } from "@/server/assets";
import { assertSameOrigin, handleApi, jsonResponse, readRequestBuffer } from "@/server/http";
import { HttpError } from "@/server/http-error";
import { importBoardPdf } from "@/server/pdf-presentations";
import { importPresentation } from "@/server/presentation-import";
import { requireSession } from "@/server/session";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ boardId: string }> }): Promise<Response> {
  return handleApi(async () => {
    assertSameOrigin(request);
    const session = await requireSession(request);
    const { boardId } = await context.params;
    await requireBoardAccess(boardId, session.user.id, "edit");
    const type = request.headers.get("content-type");
    if (!isPresentationFileType(type)) throw new HttpError(415, "INVALID_PRESENTATION_TYPE", "Выберите презентацию в формате PDF или PPTX.");
    const isPdf = type === PDF_PRESENTATION_TYPE;
    const maxBytes = presentationFileMaxBytes(type);
    return withAssetUpload(async () => {
      const source = await readRequestBuffer(request, maxBytes, isPdf ? 60_000 : 15_000).catch((error: unknown) => {
        if (error instanceof HttpError && error.code === "BODY_TOO_LARGE") {
          throw new HttpError(413, "PRESENTATION_TOO_LARGE", `Размер файла превышает ${maxBytes / (1024 * 1024)} МиБ.`);
        }
        throw error;
      });
      if (!source.length) throw new HttpError(400, "FILE_REQUIRED", "Выберите файл презентации.");
      if (isPdf) return jsonResponse({ pdf: await importBoardPdf(boardId, session.user.id, source, request.signal) }, 201);
      const slides = await importPresentation(boardId, session.user.id, source, type, request.signal);
      return jsonResponse({ slides }, 201);
    });
  });
}
