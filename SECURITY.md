# Security

Tinbox runs radio stations on air. A weakness can put the wrong thing on air or take a station
off it, so we treat every report seriously.

## Reporting a weakness

Please **do not** open a public issue. Report it privately through GitHub: on this repository's
**Security** tab, choose **Report a vulnerability**. Only the maintainers see it.

Tell us what you found, how to reproduce it, and what an attacker could do with it. If you have a
fix in mind, say so, but send no pull request until we have talked.

What happens next:

- We confirm we have your report within 3 working days.
- We tell you what we think of it, and what we will do, within 10 working days.
- We fix it, release the fix, update the stations we run, and then publish an advisory. We credit
  you in it unless you would rather not be named.

Please give us 90 days, or until a fix is out if that is sooner, before you speak about it in
public.

## What is in scope

- The cloud: the API (`apps/api`), the web app (`apps/web`), the worker (`apps/worker`).
- The box: the agent and the engine (`box/crates`), the box's disk image (`box/image`).
- The way box and cloud talk (`packages/contract`, `/box/v1`): enrolment, sign-in, tokens.
- Separation between organisations (row-level security in `packages/db`).

Out of scope: denial of service by sheer volume, reports from automated scanners without a way to
exploit them, and weaknesses in a station's own network or devices.

## Supported versions

Tinbox has not had a first release yet. Until it does, only the latest `main` gets fixes.
