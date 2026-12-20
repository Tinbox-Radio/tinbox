# infra

Tinbox on Google Cloud, as code (OpenTofu), in `europe-west1`. There is one environment so far:
**test**. Nothing here is production, and nothing for production is made without Stijn's yes.

```
bootstrap/bootstrap.sh    One time, by a person: lets GitHub deploy into the project, without a key
modules/environment       One environment: registry, database, media, secrets, the image run three ways
envs/test                 The test environment: small sizes, nothing kept from being deleted
envs/settings.sh          Reads an environment's settings for the workflow that deploys it
```

## What the test environment is

Everything lives in one Google Cloud project of its own, apart from every other project.

| What                              | As                                                              | About, a month (USD list prices, Dec 2026) |
| --------------------------------- | --------------------------------------------------------------- | ------------------------------------------ |
| The API with the web app          | Cloud Run service `tinbox`, 1 vCPU / 1 GiB, none while idle     | little: paid per request answered          |
| The loops (watch, feeds, streams) | Cloud Run worker pool `tinbox-loops`, 1 vCPU / 1 GiB, always on | 28 to 33                                   |
| A release's database step         | Cloud Run job `tinbox-release`, run by each deployment          | cents                                      |
| An operator's script              | Cloud Run job `tinbox-operator`, run by hand                    | cents                                      |
| The database                      | Cloud SQL, Postgres 18, `db-f1-micro`, 10 GB, a backup a day    | 9 to 10                                    |
| Audio                             | A bucket, seen by the containers as the folder `/media`         | 0.02 per GB                                |
| The image                         | Artifact Registry, the newest ten kept                          | cents                                      |
| Five secrets                      | Secret Manager                                                  | nothing (six are free)                     |
| A box of its own                  | Compute Engine `tinbox-box`, `e2-small`, 20 GB, an address      | about 17, and 0.12 per GB listened to      |

About 57 dollars a month as it stands, about 10 with the loops switched off
(`loops_running = false` in `envs/test/main.tf`: then nothing is watched, read or listened to).

It answers at `https://tinbox-<project number>.europe-west1.run.app`. Anybody on the internet
can reach that address, as boxes must; what they can do there is the API's own business (people
sign in, boxes sign in with their key).

## Setting it up, once

A person who owns the Google Cloud project does this; nobody else can, and the build cannot.

1. Make a project for it (not `be-solved`: its own), with a billing account:
   https://console.cloud.google.com/projectcreate
2. Open Cloud Shell (https://shell.cloud.google.com), upload `bootstrap/bootstrap.sh` (the three
   dots, "Upload") and run it with the project's id:

   ```
   bash bootstrap.sh <project-id>
   ```

3. It ends by printing six settings between braces. None is a secret. They go into
   `envs/test/settings.auto.tfvars.json`; the merge of that change is the first deployment.

What the script makes is listed at its top, and `bootstrap.test.ts` pins it: three service
accounts without keys, a bucket for OpenTofu's state, and a workload identity provider that lets
in runs of this repository's main branch and nothing else. The account GitHub deploys as can make
and change the environment's resources; it cannot change who has access to the project.

## How a deployment goes

`.github/workflows/deploy-test.yml`, after every merge to main, or by hand ("Run workflow"):

1. reads the settings; while they are empty it deploys nothing
2. becomes the deployer on Google Cloud (GitHub's own token for this run; no key is stored)
3. applies the registry, builds the image and pushes it under the commit's tag
4. applies the release job and what it needs (the first time: the database, which takes a
   quarter of an hour), and runs it: migrations, then the role the services log in as
5. applies everything else: the new version of the API and of the loops
6. asks `/health` until it names the commit, then looks at a page and at the API

Nobody applies from their own machine: the state is GitHub's to change.

## The first organisation

Once the environment answers (and until real mail is set up, the invitation is only printed):

```
gcloud run jobs execute tinbox-operator --project <project-id> --region europe-west1 --wait \
  --args="apps/api/scripts/provision-org.ts,--name,<name>,--slug,<slug>,--owner,<mail address>"
```

Without real mail the invitation's link stands in that job's log (Cloud Run, Jobs,
`tinbox-operator`, Logs), and links for a forgotten password in the service's log.

## Real mail

Invitations, links for a forgotten password and alerts go out through Resend
(https://resend.com) once two things are there: the API key, in the secret
`tinbox-resend-api-key`, and who mail comes from, `mail_from` in `envs/test/main.tf`. Without
`mail_from` every mail is printed to the logs instead. A person who owns the project does this:

1. In Resend: add a domain to send from (Domains, Add domain; a sub-domain such as
   `mail.example.com` keeps it apart from the domain's own mail), put the records Resend shows in
   that domain's DNS and wait until it says "Verified". Then API Keys, Create API key, with
   "Sending access" to that domain alone.
2. In Cloud Shell, put the key in the secret the deployment made (the key never goes into the
   repository, GitHub or OpenTofu):

   ```
   read -rs KEY && printf %s "$KEY" | gcloud secrets versions add tinbox-resend-api-key \
     --project <project-id> --data-file=- && unset KEY
   ```

3. Set `mail_from = "Tinbox <alerts@mail.example.com>"` in `envs/test/main.tf`, on that domain,
   and merge: the deployment gives the API, the loops and the operator's job both settings.

A new key: add it as a new version the same way, then deploy again (or wait for the next
deployment); a container reads the newest version when it starts. Back to printing: take
`mail_from` out again. A mail Resend refuses is in the log with Resend's reason, never with the
address; an alert's notice is tried five times, the same notice is never sent twice.

## Secrets

Every secret is made by OpenTofu as an ephemeral value and written through a write-only
argument: none is in the state, in a plan, in the repository or in GitHub. See
`modules/environment/secrets.tf`. The one exception is Resend's API key, which Resend gives: OpenTofu
makes the empty secret and its reader, and a person adds the key ("Real mail" above).

- New database passwords: raise `database_passwords_version` by one. Nothing is lost.
- A new sign-in secret and sealing key: raise `keys_version` by one. Everybody is signed out, and
  the passwords of feed sources and the communities of studio devices have to be typed in again.
  Only when a key has leaked.
- If a deployment broke while the database was first made and the release then cannot log in:
  raise `database_passwords_version` by one and deploy again.

## The test box

A box that plays around the clock, so the player, its updates and the cloud's watch on it are
tried on something that never sleeps (`modules/environment/box.tf`, `test_box = true` in
`envs/test/main.tf`). It is a virtual machine that runs the box's real system (`box/image`): the
same disk, GRUB, watchdog of systemd, sound server and agent as a station's box. It has no sound
card and plays into the sink that plays to nobody; nothing on the internet can reach it.

1. Actions, "Test box", Run workflow with "disk" ticked: the box's disk is built of main and
   given to Compute Engine as an image, then the deployment makes the machine. Once there, the
   machine keeps its disk; a newer image changes nothing on it.
2. In the web app, Settings, Boxes, Add a box to the station; the code it shows goes into
   "Test box", Run workflow, "code". The box reads it from its metadata and enrols within half
   a minute (`box/image/mkosi.extra/usr/lib/tinbox/enrol-google`).

3. To listen to it: "Test box", Run workflow, "word": a secret word of your own (16 to 64
   letters, digits, - and _). Within half a minute the box plays at
   `http://<its external address>:8000/<word>.mp3` (VLC, a browser), and to nobody at any other
   address. The external address is on the machine's page in the console.

What the machine says while it starts: `gcloud compute instances get-serial-port-output
tinbox-box --zone europe-west1-b --project <project-id>`. Making it new (a new disk, nobody's
box again): run "Test box" with "disk" and "remake" ticked.

## Into a box from afar

Every box keeps a WireGuard tunnel to the gate (`modules/environment/gate.tf`, `gate = true` in
`envs/test/main.tf`): a small machine with a fixed address that takes the tunnels on UDP 51820
and lets nothing else in but Google's own door (IAP). A box's SSH listens on its end of the
tunnel alone, and lets in root with one of `support_ssh_keys` (public keys, in
`envs/test/main.tf`); without a key no box opens its SSH. The gate passes nothing from one box
to another.

1. Put your public key in `support_ssh_keys` (`cat ~/.ssh/id_ed25519.pub`) and merge: the next
   deployment tells the API, and every box takes it within five minutes.
2. See which boxes the gate knows (their names are `<station>.<box>`):

   ```
   gcloud compute ssh tinbox-gate --zone europe-west1-b --tunnel-through-iap --project <project-id> -- tinbox-boxes
   ```

3. Log in to one, through the gate, with your own key:

   ```
   ssh -o ProxyCommand='gcloud compute ssh tinbox-gate --zone europe-west1-b --tunnel-through-iap --project <project-id> -- -W [%h]:22' root@<box's tunnel address>
   ```

The gate logs in whoever may in the project (OS Login), never a key in its metadata. It asks the
API for the boxes every half minute (`POST /gate/v1/peers`, signed in with the token
`tinbox-gate-token`, which only it and the API read). What it did: `sudo journalctl -u
tinbox-gate-sync` on the gate. The gate's service account (`tinbox-gate`) is the bootstrap's:
run it again before the first deployment with a gate.

## Taking it away

Delete the project (`gcloud projects delete <project-id>`): everything in it goes with it, and
nothing is left that costs. Then empty the settings file again, so that deployments stop.

## What it does not do yet

- A request of more than 32 MiB is refused by Cloud Run. An item's audio goes to the media
  bucket directly instead (the API opens the upload, `TINBOX_MEDIA_BUCKET`); a bulletin and an
  ad source's file still go through the API, which their size allows. A reply has no such limit
  when it is streamed, as the files a box downloads are. Neither has been tried on Google's
  own yet, only against stand-ins.
- Mail is printed to the log until real mail is set up ("Real mail" above), where whoever may
  read the project's logs can read it.
- The sign-in rate limit counts per instance of the API, not across them.
- No address of our own (`tinbox...`), only Google's.

## Working on this code

`bun test infra` runs the bootstrap against a stand-in for `gcloud`, the reader of settings, and
what the deployment workflow may do. CI's Infra job runs `tofu fmt -check` and `tofu validate`
against the pinned providers, and shellcheck. No test asks anything of Google Cloud.
