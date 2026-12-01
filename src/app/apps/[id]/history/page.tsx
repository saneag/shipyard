import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppHistory } from "@/components/AppHistory";
import { isAllowedGithubUser } from "@/lib/allowlist";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function AppHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!isAllowedGithubUser(session?.user)) redirect("/login");
  const { id } = await params;
  const app = getServices().apps.find((a) => a.id === id);
  if (!app) notFound();
  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <Link href="/" className="text-sm text-muted-foreground hover:underline">← Dashboard</Link>
      <h1 className="mb-4 mt-2 text-xl font-semibold">{app.name} history</h1>
      <AppHistory appId={app.id} />
    </main>
  );
}
