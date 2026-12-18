import { useMutation } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { Alert, Button, FormField, Stage } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { askForPasswordReset } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { errorWords } from "../lib/words.ts";
import { LanguageSwitch, rootRoute } from "./root.tsx";

export const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  component: ForgotPassword,
});

function ForgotPassword() {
  const api = useApi();
  const [email, setEmail] = useState("");
  const lang = useLang();
  const asking = useMutation({ mutationFn: (address: string) => askForPasswordReset(api, address) });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!asking.isPending) asking.mutate(email.trim());
  };

  return (
    <Stage
      title={say(lang, { en: "Forgot your password?", nl: "Wachtwoord vergeten?" })}
      lead={say(lang, {
        en: "Give the address you sign in with. A mail with a link to choose a new password goes to it.",
        nl: "Geef het adres waarmee je je aanmeldt. Er gaat een mail naartoe met een link om een nieuw wachtwoord te kiezen.",
      })}
    >
      {asking.isSuccess ? (
        // The same words whether the address has an account or not: nobody learns who has one.
        <Alert tone="ok" title={say(lang, { en: "Look at your mail", nl: "Kijk in je mailbox" })}>
          {say(lang, {
            en: `If ${asking.variables} has an account here, a link is on its way. It works for one hour.`,
            nl: `Als ${asking.variables} hier een account heeft, is er een link onderweg. Hij werkt één uur.`,
          })}
        </Alert>
      ) : (
        <>
          {asking.isError && <Alert tone="error" title={errorWords(asking.error, lang)} />}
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
            <Button type="submit" variant="primary" disabled={asking.isPending}>
              {asking.isPending
                ? say(lang, { en: "Sending…", nl: "Versturen…" })
                : say(lang, { en: "Send the link", nl: "Stuur de link" })}
            </Button>
          </form>
        </>
      )}
      <p className="text-text-secondary">
        <Link to="/sign-in">{say(lang, { en: "Back to signing in", nl: "Terug naar aanmelden" })}</Link>
      </p>
      <LanguageSwitch />
    </Stage>
  );
}
