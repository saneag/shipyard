import { redirect } from "next/navigation";
import { auth, signOut } from "@/auth";
import { Button } from "@/components/ui/button";
import { Dashboard } from "@/components/Dashboard";
import { isAllowedGithubUser } from "@/lib/allowlist";

export default async function Home() {
  const session = await auth();
  if (!isAllowedGithubUser(session?.user)) redirect("/login");
  return (
    <main className="mx-auto flex h-screen max-w-4xl flex-col px-4 py-6">
      <header className="flex shrink-0 items-center justify-between gap-3">
        <h1 className="flex items-center gap-2.5 text-xl font-semibold">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" width={36} height={36} />
          Shipyard
        </h1>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <Button type="submit" variant="outline">Sign out</Button>
        </form>
      </header>
      <Dashboard />
    </main>
  );
}
