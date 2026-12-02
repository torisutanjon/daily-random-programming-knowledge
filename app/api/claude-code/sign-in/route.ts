import { guard } from "@/lib/http/guard";
import { loginClaude } from "@/lib/llm/claude-code";

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

export async function POST(request: Request): Promise<Response> {
  const blocked = guard(request, "POST");
  if (blocked) return blocked;
  switch (await loginClaude()) {
    case "ok":
      return Response.json({ ok: true });
    case "cli_missing":
      return errorResponse(503, "claude_code_missing", "Claude Code isn't installed — install it, then try again.");
    case "superseded":
      return errorResponse(409, "superseded", "A newer sign-in replaced this one.");
    case "failed":
      return errorResponse(502, "claude_code_login_failed", "Sign-in didn't finish — try again.");
  }
}
