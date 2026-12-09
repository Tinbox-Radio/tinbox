import { useMutation } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { Alert, Button, FormField, Stage } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { askForPasswordReset } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { errorWords } from "../lib/words.ts";
import { rootRoute } from "./root.tsx";

export const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  component: ForgotPassword,
});

function ForgotPassword() {
  const api = useApi();
  const [email, setEmail] = useState("");
  const asking = useMutation({ mutationFn: (address: string) => askForPasswordReset(api, address) });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!asking.isPending) asking.mutate(email.trim());
  };

  return (
    <Stage
      title="Forgot your password?"
      lead="Give the address you sign in with. A mail with a link to choose a new password goes to it."
    >
      {asking.isSuccess ? (
        // The same words whether the address has an account or not: nobody learns who has one.
        <Alert tone="ok" title="Look at your mail">
          If {asking.variables} has an account here, a link is on its way. It works for one hour.
        </Alert>
      ) : (
        <>
          {asking.isError && <Alert tone="error" title={errorWords(asking.error)} />}
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <FormField
              label="Email"
              type="email"
              name="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Button type="submit" variant="primary" disabled={asking.isPending}>
              {asking.isPending ? "Sending…" : "Send the link"}
            </Button>
          </form>
        </>
      )}
      <p className="text-text-secondary">
        <Link to="/sign-in">Back to signing in</Link>
      </p>
    </Stage>
  );
}
