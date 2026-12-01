import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { isAllowedGithubUser } from "@/lib/allowlist";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  session: { strategy: "jwt", maxAge: 60 * 60 * 24 * 7 },
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    signIn({ profile }) {
      return isAllowedGithubUser({
        id: profile?.id as number | undefined,
        login: profile?.login as string | undefined,
      });
    },
    jwt({ token, profile }) {
      if (profile) {
        token.githubId = String(profile.id);
        token.login = profile.login;
      }
      return token;
    },
    session({ session, token }) {
      Object.assign(session.user, { id: token.githubId, login: token.login });
      return session;
    },
  },
});
