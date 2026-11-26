import { isPresentationFileType } from "@/export-worker/presentation-contract";
import { MAX_PRESENTATION_FILE_BYTES } from "@/lib/board/presentations";
import { requireBoardAccess } from "@/server/access";
import { withAssetUpload } from "@/server/assets";
import { assertSameOrigin, handleApi, jsonResponse, readRequestBuffer } from "@/server/http";
import { HttpError } from "@/server/http-error";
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
    return withAssetUpload(async () => {
      const source = await readRequestBuffer(request, MAX_PRESENTATION_FILE_BYTES).catch((error: unknown) => {
        if (error instanceof HttpError && error.code === "BODY_TOO_LARGE") {
          throw new HttpError(413, "PRESENTATION_TOO_LARGE", "Размер файла превышает 10 МиБ.");
        }
        throw error;
      });
      if (!source.length) throw new HttpError(400, "FILE_REQUIRED", "Выберите файл презентации.");
      const slides = await importPresentation(boardId, session.user.id, source, type, request.signal);
      return jsonResponse({ slides }, 201);
    });
  });
}
