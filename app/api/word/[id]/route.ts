import { NotFoundError, questionService } from "@/lib/services/questions";
import { currentWord } from "@/lib/domain/current";
import { currentDayKey } from "@/lib/domain/day";
import { createRepo, getDataDir, WORD_ID } from "@/lib/store/repo";
import { guard } from "@/lib/http/guard";

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

export async function DELETE(request: Request, { params }: RouteContext<"/api/word/[id]">): Promise<Response> {
  const blocked = guard(request, "DELETE");
  if (blocked) return blocked;
  const { id } = await params;
  if (!WORD_ID.test(id)) return errorResponse(400, "invalid_request", "Invalid word id");
  try {
    const repo = createRepo(getDataDir());
    const settings = await repo.getSettings();
    const current = currentWord(await repo.listWords(), currentDayKey(new Date(), settings.notifyTime));
    if (id === current?.id) {
      return errorResponse(409, "current_word", "Today's word can't be deleted.");
    }
    await questionService().deleteWord(id);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof NotFoundError) return errorResponse(404, "not_found", "Word not found");
    console.error(error);
    return errorResponse(500, "internal", "Something went wrong");
  }
}
