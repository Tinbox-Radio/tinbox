import { useMutation } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import { Alert, Button, FormField, Stage } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { choosePassword, PASSWORD_MAX, PASSWORD_MIN } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { errorWords, isDeadLink } from "../lib/words.ts";
import { rootRoute } from "./root.tsx";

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
  return (
    <Stage title="This link no longer works" lead="A link to choose a password works once, and for one hour.">
      <div>
        <Button asChild variant="primary">
          <Link to="/forgot-password">Ask for a new link</Link>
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
    <Stage title="Choose a new password" lead="Every device that is signed in to your account is signed out.">
      {choosing.isError && <Alert tone="error" title={errorWords(choosing.error)} />}
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <FormField
          label="New password"
          type="password"
          name="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN}
          maxLength={PASSWORD_MAX}
          hint={`${PASSWORD_MIN} characters or more.`}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button type="submit" variant="primary" disabled={choosing.isPending}>
          {choosing.isPending ? "Saving…" : "Choose this password"}
        </Button>
      </form>
    </Stage>
  );
}
