import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { LoginClient } from "./login-client";

export const dynamic = "force-dynamic";

const NOTICE_KEYS = new Set(["blocked", "pending", "activated", "reset", "expired"]);

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session?.user) {
    const banned = (session.user as { banned?: boolean | null }).banned;
    if (!banned) redirect("/dashboard");
  }
  const params = await searchParams;
  let noticeKey: string | null = null;
  for (const key of Object.keys(params)) {
    if (NOTICE_KEYS.has(key)) {
      noticeKey = key;
      break;
    }
  }
  return <LoginClient noticeKey={noticeKey} />;
}
