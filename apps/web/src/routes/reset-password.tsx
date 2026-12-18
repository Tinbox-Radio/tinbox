import { useMutation } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import { Alert, Button, FormField, Stage } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { choosePassword, PASSWORD_MAX, PASSWORD_MIN } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { errorWords, isDeadLink } from "../lib/words.ts";
import { LanguageSwitch, rootRoute } from "./root.tsx";

const Search = z.object({
  /** What the link in the mail carries. */
  token: z.string().min(1).optional().catch(undefined),
  /** Set instead of the token when the link is used up or too old. */
  error: z.string().optional().catch(undefined),
});

export const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password",
  validateSearch: (search) => Search.parse(search),
  component: ResetPassword,
});

function DeadLink() {
  const lang = useLang();
  return (
    <Stage
      title={say(lang, { en: "This link no longer works", nl: "Deze link werkt niet meer" })}
      lead={say(lang, {
        en: "A link to choose a password works once, and for one hour.",
        nl: "Een link om een wachtwoord te kiezen werkt één keer, en één uur lang.",
      })}
    >
      <div>
        <Button asChild variant="primary">
          <Link to="/forgot-password">{say(lang, { en: "Ask for a new link", nl: "Vraag een nieuwe link" })}</Link>
        </Button>
      </div>
    </Stage>
  );
}

function ResetPassword() {
  const api = useApi();
  const navigate = useNavigate();
  const { token, error } = resetPasswordRoute.useSearch();
  const [password, setPassword] = useState("");
  const lang = useLang();

  const choosing = useMutation({
    mutationFn: (input: { token: string; password: string }) => choosePassword(api, input),
    onSuccess: () => navigate({ to: "/sign-in", search: { note: "password-changed" } }),
  });

  if (token === undefined || error !== undefined || isDeadLink(choosing.error)) return <DeadLink />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!choosing.isPending) choosing.mutate({ token, password });
  };

  return (
    <Stage
      title={say(lang, { en: "Choose a new password", nl: "Kies een nieuw wachtwoord" })}
      lead={say(lang, {
        en: "Every device that is signed in to your account is signed out.",
        nl: "Elk toestel dat met je account is aangemeld, wordt afgemeld.",
      })}
    >
      {choosing.isError && <Alert tone="error" title={errorWords(choosing.error, lang)} />}
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <FormField
          label={say(lang, { en: "New password", nl: "Nieuw wachtwoord" })}
          type="password"
          name="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN}
          maxLength={PASSWORD_MAX}
          hint={say(lang, { en: `${PASSWORD_MIN} characters or more.`, nl: `${PASSWORD_MIN} tekens of meer.` })}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button type="submit" variant="primary" disabled={choosing.isPending}>
          {choosing.isPending
            ? say(lang, { en: "Saving…", nl: "Bewaren…" })
            : say(lang, { en: "Choose this password", nl: "Kies dit wachtwoord" })}
        </Button>
      </form>
      <LanguageSwitch />
    </Stage>
  );
}
