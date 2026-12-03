import { currentWord } from "@/lib/domain/current";
import { currentDayKey, nextFireAt } from "@/lib/domain/day";
import { CorruptFileError, createRepo, getDataDir } from "@/lib/store/repo";
import { guard } from "@/lib/http/guard";

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

export async function GET(request: Request): Promise<Response> {
  const blocked = guard(request, "GET");
  if (blocked) return blocked;
  try {
    const repo = createRepo(getDataDir());
    const settings = await repo.getSettings();
    const now = new Date();
    const dayKey = currentDayKey(now, settings.notifyTime);
    const daily = await repo.getWord(dayKey); // throws CorruptFileError on a bad daily file
    return Response.json({
      dayKey,
      hasWord: daily !== null || currentWord(await repo.listWords(), dayKey) !== undefined,
      nextFireAt: nextFireAt(now, settings.notifyTime).toISOString(),
      launchAtLogin: settings.launchAtLogin,
      unattended: settings.provider !== "chatgpt",
    });
  } catch (error) {
    if (error instanceof CorruptFileError) {
      return errorResponse(500, "corrupt_file", error.message);
    }
    console.error(error);
    return errorResponse(500, "internal", "Something went wrong");
  }
}
