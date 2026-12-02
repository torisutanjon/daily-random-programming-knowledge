import { createChatgptProvider } from "@/lib/llm/chatgpt";
import { PROVIDER_ERRORS, ProviderError } from "@/lib/llm/errors";
import { createRepo, getDataDir } from "@/lib/store/repo";
import { guard } from "@/lib/http/guard";

export async function POST(request: Request): Promise<Response> {
  const blocked = guard(request, "POST");
  if (blocked) return blocked;
  try {
    const settings = await createRepo(getDataDir()).getSettings();
    await createChatgptProvider({ model: settings.chatgptModel }).gradeAnswer({
      prompt: "What is 2 + 2?",
      rubric: ["Says 4"],
      answer: "4",
    });
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof ProviderError) {
      return Response.json({ error: PROVIDER_ERRORS[error.reason] }, { status: 502 });
    }
    console.error(error);
    return Response.json({ error: { code: "internal", message: "Something went wrong" } }, { status: 500 });
  }
}
