import { signIn } from "@/auth";

export default function LoginPage() {
  return (
    <main className="login">
      <h1>Shipyard</h1>
      <form
        action={async () => {
          "use server";
          await signIn("github", { redirectTo: "/" });
        }}
      >
        <button type="submit">Sign in with GitHub</button>
      </form>
    </main>
  );
}
