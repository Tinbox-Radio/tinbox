import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, createRoute, redirect, useRouter } from "@tanstack/react-router";
import { Alert, Button, FormField, Stage } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { signIn } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { meQuery } from "../app/queries.ts";
import { say } from "../lib/language.ts";
import { safeNext } from "../lib/next.ts";
import { signInWords } from "../lib/words.ts";
import { LanguageSwitch, rootRoute } from "./root.tsx";

const Search = z.object({
  /** Where to go once signed in. Written by anyone: `safeNext` decides whether it is followed. */
  next: z.string().optional().catch(undefined),
  /** What just happened, to say so above the form. */
  note: z.enum(["password-changed", "signed-out"]).optional().catch(undefined),
});

export const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  validateSearch: (search) => Search.parse(search),
  beforeLoad: async ({ context, search }) => {
    // Somebody who is signed in already has no use for this screen.
    const me = await context.queryClient.ensureQueryData(meQuery(context.api)).catch(() => null);
    if (me !== null) throw redirect({ href: safeNext(search.next) });
  },
  component: SignIn,
});

function SignIn() {
  const api = useApi();
  const queryClient = useQueryClient();
  const router = useRouter();
  const search = signInRoute.useSearch();
  const lang = useLang();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const entering = useMutation({
    mutationFn: () => signIn(api, { email: email.trim(), password }),
    onSuccess: async () => {
      // Whatever was read before belongs to nobody, or to somebody else.
      queryClient.clear();
      await router.navigate({ href: safeNext(search.next) });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!entering.isPending) entering.mutate();
  };

  return (
    <Stage title={say(lang, { en: "Sign in", nl: "Aanmelden" })}>
      {search.note === "password-changed" && !entering.isError && (
        <Alert tone="ok" title={say(lang, { en: "Your password is changed", nl: "Je wachtwoord is gewijzigd" })}>
          {say(lang, { en: "Sign in with the new one.", nl: "Meld je aan met het nieuwe." })}
        </Alert>
      )}
      {entering.isError && <Alert tone="error" title={signInWords(entering.error, lang)} />}
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <FormField
          label={say(lang, { en: "Email", nl: "E-mail" })}
          type="email"
          name="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <FormField
          label={say(lang, { en: "Password", nl: "Wachtwoord" })}
          type="password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button type="submit" variant="primary" disabled={entering.isPending}>
          {entering.isPending
            ? say(lang, { en: "Signing in…", nl: "Aanmelden…" })
            : say(lang, { en: "Sign in", nl: "Aanmelden" })}
        </Button>
      </form>
      <p className="text-text-secondary">
        <Link to="/forgot-password">{say(lang, { en: "Forgot your password?", nl: "Wachtwoord vergeten?" })}</Link>
      </p>
      <LanguageSwitch />
    </Stage>
  );
}
