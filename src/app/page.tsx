import { redirect } from "next/navigation";
import { auth, signOut } from "@/auth";
import { Dashboard } from "@/components/Dashboard";
import { isAllowedGithubUser } from "@/lib/allowlist";

export default async function Home() {
  const session = await auth();
  if (!isAllowedGithubUser(session?.user)) redirect("/login");
  return (
    <main>
      <header className="top">
        <h1>Shipyard</h1>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button type="submit">Sign out</button>
        </form>
      </header>
      <Dashboard />
    </main>
  );
}
