import { handleApi } from "@/server/http";
import { downloadPdfAssetPage } from "@/server/pdf-presentations";
import { requireSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ assetId: string; page: string }> }): Promise<Response> {
  return handleApi(async () => {
    const session = await requireSession(request);
    const { assetId, page } = await context.params;
    const index = /^[1-9]\d{0,3}$/.test(page) ? Number(page) : 0;
    return downloadPdfAssetPage(assetId, index, session.user.id, request.signal);
  });
}
