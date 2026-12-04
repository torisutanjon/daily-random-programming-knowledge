import { z } from "zod";
import { NotFoundError, questionService } from "@/lib/services/questions";
import { CorruptFileError, WORD_ID } from "@/lib/store/repo";
import { guard } from "@/lib/http/guard";

const bodySchema = z.object({
  id: z.string().regex(WORD_ID),
  questionId: z.string().min(1),
});

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

export async function POST(request: Request): Promise<Response> {
  const blocked = guard(request, "POST");
  if (blocked) return blocked;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return errorResponse(400, "invalid_request", "Body must be JSON");
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return errorResponse(400, "invalid_request", parsed.error.issues[0]?.message ?? "Invalid request");
  }
  try {
    return Response.json(await questionService().reveal(parsed.data));
  } catch (error) {
    if (error instanceof NotFoundError) return errorResponse(404, "not_found", error.message);
    if (error instanceof CorruptFileError) return errorResponse(500, "corrupt_file", error.message);
    console.error(error);
    return errorResponse(500, "internal", "Something went wrong");
  }
}
