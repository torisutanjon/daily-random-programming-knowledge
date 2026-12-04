import { sanitizeWord } from "@/lib/domain/sanitize";
import { PROVIDER_ERRORS, ProviderError } from "@/lib/llm/errors";
import { getProvider } from "@/lib/llm/provider";
import { createTodayService, GenerationError } from "@/lib/services/today";
import { CorruptFileError, createRepo, getDataDir } from "@/lib/store/repo";
import { guard } from "@/lib/http/guard";

// One service per server process, so its in-flight lock covers every request.
const service = createTodayService({
  repo: createRepo(getDataDir()),
  getProvider,
  now: () => new Date(),
  rng: Math.random,
});

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

function toErrorResponse(error: unknown): Response {
  if (error instanceof ProviderError) {
    console.error(error.cause ?? error);
    const { code, message } = PROVIDER_ERRORS[error.reason];
    return errorResponse(502, code, message);
  }
  if (error instanceof GenerationError && error.reason === "attended_only") return errorResponse(409, error.reason, error.message);
  if (error instanceof GenerationError) return errorResponse(502, error.reason, error.message);
  if (error instanceof CorruptFileError) return errorResponse(500, "corrupt_file", error.message);
  console.error(error);
  return errorResponse(500, "internal", "Something went wrong");
}

export async function GET(request: Request): Promise<Response> {
  const blocked = guard(request, "GET");
  if (blocked) return blocked;
  try {
    const unattended = new URL(request.url).searchParams.get("unattended") === "1";
    const word = await service.getToday({ unattended });
    return Response.json(sanitizeWord(word));
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const blocked = guard(request, "POST");
  if (blocked) return blocked;
  try {
    return Response.json(sanitizeWord(await service.addWord()), { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
