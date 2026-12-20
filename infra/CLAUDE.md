# infra/

Read `README.md` here first: what the test environment is, how it is set up and deployed.

- **Test only.** `envs/test` is the only environment. Production (an `envs/prod`, another project,
  a domain) is not written, applied or prepared without Stijn's explicit yes.
- **Nobody applies by hand.** `.github/workflows/deploy-test.yml` is the only thing that runs
  `tofu apply`. Never add a way to apply from a machine, and never a `destroy` to a workflow.
- **No key of Google Cloud anywhere.** GitHub is let in by workload identity federation for
  runs of this repository's main branch. Never add a service account key, a `credentials_json`
  or a repository secret that holds one.
- **No secret in the state.** A secret is an `ephemeral` value written through a write-only
  argument (`*_wo` with its `*_wo_version`). Never `secret_data`, never `password`, never an
  output or a variable that carries one. `envs/*/settings.auto.tfvars.json` holds names, not secrets.
  A secret another service gives (Resend's API key) is the one exception: OpenTofu makes the
  empty secret and who reads it, a person adds its value with `gcloud secrets versions add`
  (README.md, "Real mail"), and nothing reads it until the setting that uses it (`mail_from`) is
  set, since a container whose secret has no version does not start.
- **This code changes no access to the project.** Service accounts, their roles in the project
  and the identity provider are the bootstrap's, run by a person. The deployer has no role that
  could change them: keep it so. What a resource's own readers are (a secret, the media bucket)
  is said here, on that resource.
- **The bootstrap is a contract with a person's shell.** Every command names the project;
  it is safe to run again; `bootstrap.test.ts` pins every role it gives. A change there starts in
  that test.
- **The workflow and the module name the same things.** The release job's name, the image's
  path and the OpenTofu version stand in both; `envs/deploy.test.ts` fails when they part.
- **Every workflow is pinned here.** `envs/workflows.ts` reads them, and `deploy.test.ts` names
  each one that exists: a new workflow is added to that list with tests of what it may do. The
  one that makes a stick for a box (`box-stick.yml`) deploys nothing; its tests are here too
  (`envs/box-stick.test.ts`), and its rules are in `box/CLAUDE.md`. So does the one that makes
  a signed new system for boxes (`box-release.yml`, `envs/box-release.test.ts`): it alone may
  name a secret (the signing key, in the environment `box-release`), and only in its step that signs.
  The test box's (`test-box.yml`, `envs/test-box.test.ts`) acts as the deployer but applies
  nothing: it lays an image in and gives the box a code, then starts the deployment.
- `tofu` cannot be installed in the cloud build environment (its hosts are blocked on purpose):
  CI's Infra job is where `tofu fmt -check` and `tofu validate` run. Keep to the formatter's
  alignment (the `=` of consecutive one-line arguments in one column).
- Providers are pinned exactly in `envs/*/main.tf`, and `.terraform.lock.hcl` beside it holds their
  hashes; the module only says what it needs at least. To move a provider, change its version:
  CI's Infra job then fails and prints the lock file that fits, to commit as it stands.
- Postgres on Cloud SQL gives no superuser. `scripts/try-image.sh` runs a release as such an
  owner; a migration that needs more fails there.
