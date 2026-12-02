import { signIn } from "@/auth";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  return (
    <main className="grid min-h-screen place-content-center justify-items-center gap-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="" width={96} height={96} />
      <h1 className="text-2xl font-semibold">Shipyard</h1>
      <form
        action={async () => {
          "use server";
          await signIn("github", { redirectTo: "/" });
        }}
      >
        <Button type="submit">Sign in with GitHub</Button>
      </form>
    </main>
  );
}
