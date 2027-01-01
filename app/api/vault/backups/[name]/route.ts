import { apiError, enforceUserRateLimit, requireSession } from "@/lib/api";
import { readUserBackup } from "@/lib/services/user-backup";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ name: string }> },
): Promise<Response> {
  try {
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "user-backup", 60, 60);
    const { name } = await context.params;
    const { content } = await readUserBackup(user.id, name);
    return new Response(content, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
