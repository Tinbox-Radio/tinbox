import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import { Alert, Button, FormField, Stage } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { isApiError, isSignedOut } from "../api/client.ts";
import { acceptInvitation, type Invitation } from "../api/invitations.ts";
import { PASSWORD_MAX, PASSWORD_MIN, signOut, type Me } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { invitationQuery, meQuery } from "../app/queries.ts";
import { errorWords } from "../lib/words.ts";
import { rootRoute } from "./root.tsx";

/** The link of an invitation mail. Needs nobody signed in: the token is the key. */
export const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$token",
  component: Invite,
});

/** How an invitation stands for whoever opened its link. */
export type InviteCase = "new-account" | "join" | "sign-in" | "other-account";

/**
 * What the screen offers: someone new makes an account; someone with an account joins when
 * signed in to it, signs in first when signed out, and is told when signed in as somebody else.
 */
export function inviteCase(invitation: Invitation, me: Me | null): InviteCase {
  if (!invitation.accountExists) return "new-account";
  if (me === null) return "sign-in";
  return me.user.email.toLowerCase() === invitation.email.toLowerCase() ? "join" : "other-account";
}

function Invite() {
  const api = useApi();
  const { token } = inviteRoute.useParams();
  const invitation = useQuery({ ...invitationQuery(api, token), retry: false });
  // Being signed out is one of the answers here, not a failure.
  const me = useQuery({ ...meQuery(api), retry: false });

  if (invitation.isPending || (me.isPending && me.fetchStatus !== "idle")) {
    return <Stage title="Your invitation" lead="One moment…" />;
  }
  if (invitation.isError) {
    if (isApiError(invitation.error) && invitation.error.status === 404) {
      return (
        <Stage
          title="This invitation no longer works"
          lead="It was used already, taken back, or it is more than seven days old. Ask whoever invited you to send a new one."
        >
          <p className="text-text-secondary">
            <Link to="/sign-in">Sign in</Link>
          </p>
        </Stage>
      );
    }
    return (
      <Stage title="Your invitation">
        <Alert tone="error" title={errorWords(invitation.error)} />
      </Stage>
    );
  }
  if (me.isError && !isSignedOut(me.error)) {
    return (
      <Stage title="Your invitation">
        <Alert tone="error" title={errorWords(me.error)} />
      </Stage>
    );
  }
  return <Accept token={token} invitation={invitation.data} me={me.data ?? null} />;
}

function Accept({ token, invitation, me }: { token: string; invitation: Invitation; me: Me | null }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const how = inviteCase(invitation, me);

  const accepting = useMutation({
    mutationFn: (account?: { name: string; password: string }) => acceptInvitation(api, token, account),
    onSuccess: async () => {
      // A new account, or one more organisation: who I am has changed.
      queryClient.clear();
      await navigate({ to: "/" });
    },
  });
  const leaving = useMutation({
    mutationFn: () => signOut(api),
    onSuccess: () => {
      queryClient.clear();
    },
  });

  const title = `Join ${invitation.orgName} on Tinbox`;
  const failed = accepting.isError ? accepting.error : leaving.isError ? leaving.error : null;
  const problem = failed === null ? null : <Alert tone="error" title={errorWords(failed)} />;

  if (how === "new-account") {
    const submit = (event: FormEvent) => {
      event.preventDefault();
      if (!accepting.isPending) accepting.mutate({ name: name.trim(), password });
    };
    return (
      <Stage
        title={title}
        lead={`You were invited as ${invitation.email}. Choose a name and a password to make your account.`}
      >
        {problem}
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <FormField
            label="Your name"
            name="name"
            autoComplete="name"
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <FormField
            label="Password"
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
          <Button type="submit" variant="primary" disabled={accepting.isPending}>
            {accepting.isPending ? "Making your account…" : "Make my account and join"}
          </Button>
        </form>
      </Stage>
    );
  }

  if (how === "join") {
    return (
      <Stage title={title} lead={`You are signed in as ${invitation.email}.`}>
        {problem}
        <div>
          <Button variant="primary" disabled={accepting.isPending} onClick={() => accepting.mutate(undefined)}>
            {accepting.isPending ? "Joining…" : `Join ${invitation.orgName}`}
          </Button>
        </div>
      </Stage>
    );
  }

  if (how === "sign-in") {
    return (
      <Stage title={title} lead={`${invitation.email} has an account already. Sign in to it to accept.`}>
        <div>
          <Button asChild variant="primary">
            <Link to="/sign-in" search={{ next: `/invite/${token}` }}>
              Sign in to accept
            </Link>
          </Button>
        </div>
      </Stage>
    );
  }

  return (
    <Stage
      title={title}
      lead={`This invitation is for ${invitation.email}, and you are signed in as ${me?.user.email ?? "somebody else"}. Sign out, then sign in as ${invitation.email} to accept.`}
    >
      {problem}
      <div>
        <Button variant="primary" disabled={leaving.isPending} onClick={() => leaving.mutate()}>
          {leaving.isPending ? "Signing out…" : "Sign out"}
        </Button>
      </div>
    </Stage>
  );
}
