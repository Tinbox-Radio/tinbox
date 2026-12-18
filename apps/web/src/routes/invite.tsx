import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import { Alert, Button, FormField, Stage } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { isApiError, isSignedOut } from "../api/client.ts";
import { acceptInvitation, type Invitation } from "../api/invitations.ts";
import { chooseLanguage, PASSWORD_MAX, PASSWORD_MIN, signOut, type Me } from "../api/session.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { invitationQuery, meQuery } from "../app/queries.ts";
import { say } from "../lib/language.ts";
import { errorWords } from "../lib/words.ts";
import { LanguageSwitch, rootRoute } from "./root.tsx";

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
  const lang = useLang();
  const yours = say(lang, { en: "Your invitation", nl: "Je uitnodiging" });

  if (invitation.isPending || (me.isPending && me.fetchStatus !== "idle")) {
    return <Stage title={yours} lead={say(lang, { en: "One moment…", nl: "Een ogenblik…" })} />;
  }
  if (invitation.isError) {
    if (isApiError(invitation.error) && invitation.error.status === 404) {
      return (
        <Stage
          title={say(lang, { en: "This invitation no longer works", nl: "Deze uitnodiging werkt niet meer" })}
          lead={say(lang, {
            en: "It was used already, taken back, or it is more than seven days old. Ask whoever invited you to send a new one.",
            nl: "Ze werd al gebruikt, ingetrokken, of is ouder dan zeven dagen. Vraag wie je uitnodigde om een nieuwe te sturen.",
          })}
        >
          <p className="text-text-secondary">
            <Link to="/sign-in">{say(lang, { en: "Sign in", nl: "Aanmelden" })}</Link>
          </p>
        </Stage>
      );
    }
    return (
      <Stage title={yours}>
        <Alert tone="error" title={errorWords(invitation.error, lang)} />
      </Stage>
    );
  }
  if (me.isError && !isSignedOut(me.error)) {
    return (
      <Stage title={yours}>
        <Alert tone="error" title={errorWords(me.error, lang)} />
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
  const lang = useLang();

  const accepting = useMutation({
    mutationFn: async (account?: { name: string; password: string }) => {
      await acceptInvitation(api, token, account);
      // A new account starts in the language its person read the invitation in.
      if (account !== undefined) await chooseLanguage(api, lang).catch(() => undefined);
    },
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

  const title = say(lang, {
    en: `Join ${invitation.orgName} on Tinbox`,
    nl: `Word lid van ${invitation.orgName} op Tinbox`,
  });
  const failed = accepting.isError ? accepting.error : leaving.isError ? leaving.error : null;
  const problem = failed === null ? null : <Alert tone="error" title={errorWords(failed, lang)} />;

  if (how === "new-account") {
    const submit = (event: FormEvent) => {
      event.preventDefault();
      if (!accepting.isPending) accepting.mutate({ name: name.trim(), password });
    };
    return (
      <Stage
        title={title}
        lead={say(lang, {
          en: `You were invited as ${invitation.email}. Choose a name and a password to make your account.`,
          nl: `Je werd uitgenodigd als ${invitation.email}. Kies een naam en een wachtwoord om je account te maken.`,
        })}
      >
        {problem}
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <FormField
            label={say(lang, { en: "Your name", nl: "Je naam" })}
            name="name"
            autoComplete="name"
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <FormField
            label={say(lang, { en: "Password", nl: "Wachtwoord" })}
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
          <Button type="submit" variant="primary" disabled={accepting.isPending}>
            {accepting.isPending
              ? say(lang, { en: "Making your account…", nl: "Je account wordt gemaakt…" })
              : say(lang, { en: "Make my account and join", nl: "Maak mijn account en word lid" })}
          </Button>
        </form>
        <LanguageSwitch />
      </Stage>
    );
  }

  if (how === "join") {
    return (
      <Stage
        title={title}
        lead={say(lang, {
          en: `You are signed in as ${invitation.email}.`,
          nl: `Je bent aangemeld als ${invitation.email}.`,
        })}
      >
        {problem}
        <div>
          <Button variant="primary" disabled={accepting.isPending} onClick={() => accepting.mutate(undefined)}>
            {accepting.isPending
              ? say(lang, { en: "Joining…", nl: "Lid worden…" })
              : say(lang, { en: `Join ${invitation.orgName}`, nl: `Word lid van ${invitation.orgName}` })}
          </Button>
        </div>
      </Stage>
    );
  }

  if (how === "sign-in") {
    return (
      <Stage
        title={title}
        lead={say(lang, {
          en: `${invitation.email} has an account already. Sign in to it to accept.`,
          nl: `${invitation.email} heeft al een account. Meld je ermee aan om te aanvaarden.`,
        })}
      >
        <div>
          <Button asChild variant="primary">
            <Link to="/sign-in" search={{ next: `/invite/${token}` }}>
              {say(lang, { en: "Sign in to accept", nl: "Meld je aan om te aanvaarden" })}
            </Link>
          </Button>
        </div>
      </Stage>
    );
  }

  return (
    <Stage
      title={title}
      lead={say(lang, {
        en: `This invitation is for ${invitation.email}, and you are signed in as ${me?.user.email ?? "somebody else"}. Sign out, then sign in as ${invitation.email} to accept.`,
        nl: `Deze uitnodiging is voor ${invitation.email}, en je bent aangemeld als ${me?.user.email ?? "iemand anders"}. Meld je af, en meld je dan aan als ${invitation.email} om te aanvaarden.`,
      })}
    >
      {problem}
      <div>
        <Button variant="primary" disabled={leaving.isPending} onClick={() => leaving.mutate()}>
          {leaving.isPending
            ? say(lang, { en: "Signing out…", nl: "Afmelden…" })
            : say(lang, { en: "Sign out", nl: "Afmelden" })}
        </Button>
      </div>
    </Stage>
  );
}
