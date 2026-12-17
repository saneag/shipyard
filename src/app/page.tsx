import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { HouseArrowRight, LogOut } from "lucide-react";
import { auth, signOut } from "@/auth";
import { Button } from "@/components/ui/button";
import { Dashboard } from "@/components/Dashboard";
import { isAllowedGithubUser } from "@/lib/allowlist";
import { logoutEverywhere } from "@/lib/logout-all";
import { isSessionRevoked } from "@/lib/session-revocation";

export default async function Home() {
  const session = await auth();
  const issuedAt = (session?.user as { issuedAt?: number } | undefined)?.issuedAt;
  if (!isAllowedGithubUser(session?.user) || isSessionRevoked(issuedAt)) redirect("/login");
  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex shrink-0 items-center gap-2.5 text-xl font-semibold">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" width={36} height={36} />
          Shipyard
        </h1>
        <div className="flex flex-wrap gap-2">
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/login" });
            }}
          >
            <Button type="submit" variant="outline" title="Sign out" className="max-sm:size-9 max-sm:px-0">
              <LogOut />
              <span className="max-sm:sr-only">Sign out</span>
            </Button>
          </form>
          <form
            action={async () => {
              "use server";
              const current = await auth();
              if (!isAllowedGithubUser(current?.user)) return;
              await logoutEverywhere(await headers());
              await signOut({ redirectTo: "/login" });
            }}
          >
            <Button type="submit" variant="outline" title="Sign out of all devices" className="max-sm:size-9 max-sm:px-0">
              <HouseArrowRight />
              <span className="max-sm:sr-only">Sign out of all devices</span>
            </Button>
          </form>
        </div>
      </header>
      <Dashboard />
    </main>
  );
}
