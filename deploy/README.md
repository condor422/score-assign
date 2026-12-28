# Deploying to Google Cloud

Two Cloud Run services (`api`, `web`) in front of one MongoDB cluster. Tenants
are addressed by subdomain, so the whole platform needs a single wildcard host
rather than per-tenant infrastructure.

## One-time setup

```bash
PROJECT_ID=your-project
REGION=us-west1

gcloud config set project "$PROJECT_ID"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com secretmanager.googleapis.com

gcloud artifacts repositories create score-assign \
  --repository-format=docker --location="$REGION"

# Source staging bucket for CI builds (keeps deploy access off other buckets)
gcloud storage buckets create gs://"$PROJECT_ID"-build-src \
  --location="$REGION" --uniform-bucket-level-access
```

### Secrets

Never place these in the blueprint, the image, or `cloudbuild.yaml`.

```bash
printf '%s' 'mongodb+srv://...' | gcloud secrets create mongodb-uri --data-file=-
openssl rand -base64 48 | tr -d '\n' | gcloud secrets create jwt-access-secret --data-file=-
openssl rand -base64 48 | tr -d '\n' | gcloud secrets create jwt-refresh-secret --data-file=-
```

Both Cloud Run services run as a dedicated `score-assign-run` service account
(`_RUN_SA` in `cloudbuild.yaml`), which needs `roles/secretmanager.secretAccessor`
on each secret:

```bash
gcloud iam service-accounts create score-assign-run \
  --display-name="score-assign Cloud Run runtime"
RUN_SA=score-assign-run@"$PROJECT_ID".iam.gserviceaccount.com
for s in mongodb-uri jwt-access-secret jwt-refresh-secret; do
  gcloud secrets add-iam-policy-binding "$s" \
    --member="serviceAccount:$RUN_SA" --role=roles/secretmanager.secretAccessor
done
```

### Part PDF storage (Cloud Storage)

Song part PDFs are stored in a private Cloud Storage bucket, written by a
dedicated service account that has `roles/storage.objectAdmin` on that bucket
only. Its key is kept in Secret Manager as `gcs-sa-key`, and the API reads it from
`GCS_CREDENTIALS_JSON`. Run this once, **before** deploying a build that uses
PDFs, because the deploy step mounts that secret:

```bash
PROJECT_ID=scoreassign REGION=us-west1 ./deploy/setup-storage.sh
```

The script is idempotent. The account that runs it needs Storage Admin,
Service Account Admin, Service Account Key Admin (or Owner), Project IAM Admin
and Secret Manager Admin. It:

1. creates `gs://scoreassign-part-pdfs` (uniform access, public access prevention);
2. creates `score-assign-storage@…` and grants it `roles/storage.objectAdmin` on the bucket;
3. creates a JSON key for it and stores it as the `gcs-sa-key` secret;
4. lets the runtime account (`score-assign-run`) read that secret.

The bucket name lives in `_GCS_BUCKET` in `cloudbuild.yaml`. API settings:

| Variable | Meaning |
| --- | --- |
| `STORAGE_PROVIDER` | `gcs` in production (required); `local` writes under `LOCAL_STORAGE_DIR` for development |
| `GCS_BUCKET` | Bucket name |
| `GCS_CREDENTIALS_JSON` | Service-account key JSON. When empty, Application Default Credentials are used, so locally you can set `GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json` instead |

Uploads have no app-side size limit and stream through nginx and the API into
the bucket. Cloud Run still caps a single HTTP/1 request at 32 MiB, so split
larger scores into several PDFs (a part may have any number of files).

### Email

Emails (signup verification, welcome, password reset, invites, musician links)
are written to the log unless SendGrid is enabled:

| Variable | Meaning |
| --- | --- |
| `EMAIL_PROVIDER` | `log` (default) or `sendgrid` |
| `EMAIL_FROM` | Sender address; must be a verified SendGrid sender |
| `SENDGRID_API_KEY` | SendGrid API key with Mail Send access. When missing, the API logs a warning and keeps logging emails instead of sending them |
| `EMAIL_MAX_ATTACHMENT_BYTES` | Total part-PDF size an assignment email may attach (default 20 MiB, under SendGrid's 30 MB limit after encoding). Larger bundles get a link to the musician portal, where the PDFs can be downloaded |
| `AUTH_EMAIL_MIN_RESPONSE_MS` | Minimum time forgot-password and resend-verification take to answer (default 1500 ms), so the response time does not reveal registered addresses |

To enable it, store the key as a secret, grant the runtime account access as
above, and add `SENDGRID_API_KEY=sendgrid-api-key:latest` to `--set-secrets` and
`EMAIL_PROVIDER=sendgrid` to `--update-env-vars` in `cloudbuild.yaml`.

### Platform admins

| Variable | Meaning |
| --- | --- |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated bootstrap list of email addresses auto-granted `isPlatformAdmin` on sign-in or session refresh (case-insensitive, whitespace trimmed). Grants are persisted to `PlatformUser`; removing an email from the env var does not revoke an already-persisted flag (revocation stays a MongoDB update or future admin-UI action) |

Because `deploy/cloudbuild.yaml` uses `--update-env-vars` for `score-assign-api`,
`PLATFORM_ADMIN_EMAILS` can be configured directly on the Cloud Run service (e.g.
`gcloud run services update score-assign-api --region "$REGION" --update-env-vars "^@^PLATFORM_ADMIN_EMAILS=a@example.com,b@example.com"`)
and will be preserved across routine deploys.

### MongoDB

Cloud Run has no managed MongoDB, so use MongoDB Atlas (or a self-managed
cluster). The API opens **one** connection pool and switches databases per
tenant (`sa_tenant_<tenantId>`), so a single M10-class cluster serves many
tenants. Restrict network access to the Cloud Run egress addresses by attaching
a VPC connector with a static NAT IP, then allowlisting that IP in Atlas.

## Deploy

```bash
gcloud builds submit --config deploy/cloudbuild.yaml \
  --substitutions=_REGION="$REGION",_API_ORIGIN=https://api.scoreassign.com,SHORT_SHA="$(git rev-parse --short=7 HEAD)"
```

`SHORT_SHA` is only filled in automatically for trigger-based builds, so pass it
explicitly; it tags both images.

## CI deploys

`.github/workflows/deploy.yml` runs the same `gcloud builds submit` command on
every push to `main` and on manual `workflow_dispatch`. Cloud Build runs lint,
typecheck and tests, builds both images, and deploys `score-assign-api` and
`score-assign-web`.

| Name | Kind | Value |
| --- | --- | --- |
| `GCP_SA_KEY` | Actions secret | JSON key of the deploy service account |
| `GCP_PROJECT_ID` | Actions variable | GCP project ID |
| `GCP_REGION` | Actions variable | Cloud Run / Artifact Registry region (e.g. `us-west1`) |

```bash
gh secret set GCP_SA_KEY --repo condor422/score-assign < key.json
gh variable set GCP_PROJECT_ID --repo condor422/score-assign --body "$PROJECT_ID"
gh variable set GCP_REGION --repo condor422/score-assign --body "$REGION"
```

Or add them under **Settings → Secrets and variables → Actions**. Delete the
local `key.json` afterwards; never commit it.

The deploy service account needs at least:

- `roles/cloudbuild.builds.editor` — submit builds
- `roles/run.admin` — deploy Cloud Run services
- `roles/artifactregistry.writer` — push images
- `roles/iam.serviceAccountUser` — act as the Cloud Build and Cloud Run runtime service accounts
- `roles/serviceusage.serviceUsageConsumer` — use the project's enabled APIs
- `roles/logging.viewer` — stream build logs back to the workflow (`logging: CLOUD_LOGGING_ONLY`)

```bash
SA=score-assign-deployer@"$PROJECT_ID".iam.gserviceaccount.com
for role in roles/cloudbuild.builds.editor roles/run.admin \
  roles/artifactregistry.writer roles/iam.serviceAccountUser \
  roles/serviceusage.serviceUsageConsumer roles/logging.viewer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:$SA" --role="$role"
done
```

The workflow stages source in `gs://<project>-build-src` (via
`--gcs-source-staging-dir`) rather than the default `<project>_cloudbuild`
bucket. Grant storage on that bucket only, never project-wide:

```bash
gcloud storage buckets add-iam-policy-binding gs://"$PROJECT_ID"-build-src \
  --member="serviceAccount:$SA" --role=roles/storage.admin
```

The deploy service account only *submits* the build. The steps in
`cloudbuild.yaml` (push images, `gcloud run deploy`) run as Cloud Build's own
service account, which needs its own grants. Which account that is depends on
the project (the Compute Engine default account if the Compute API is enabled,
otherwise `<number>@cloudbuild.gserviceaccount.com`), so look it up rather than
guessing; it is also shown under **Cloud Build → Settings**.

- `roles/artifactregistry.writer` — push the `api` and `web` images
- `roles/run.admin` — deploy services and set `--allow-unauthenticated`
- `roles/iam.serviceAccountUser` — deploy as the Cloud Run runtime service account
- `roles/logging.logWriter` — write build logs (`logging: CLOUD_LOGGING_ONLY`)
- `roles/storage.objectViewer` on `gs://<project>-build-src` only — fetch the staged source

```bash
BUILD_SA=$(gcloud builds get-default-service-account \
  --format='value(serviceAccountEmail)' | sed 's#.*/##')
for role in roles/artifactregistry.writer roles/run.admin \
  roles/iam.serviceAccountUser roles/logging.logWriter; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:$BUILD_SA" --role="$role"
done
gcloud storage buckets add-iam-policy-binding gs://"$PROJECT_ID"-build-src \
  --member="serviceAccount:$BUILD_SA" --role=roles/storage.objectViewer
```

## DNS

Tenant workspaces live at `<slug>.scoreassign.com`, so a wildcard record is
required.

Cloud Run domain mappings do not support wildcards, so an external HTTPS load
balancer fronts both services with a Google-managed wildcard certificate
(`scoreassign.com` + `*.scoreassign.com`). `/api/*` routes to the `api` service
through the same load balancer so the refresh cookie stays first-party for
every tenant subdomain; everything else goes to `web`.

The API resolves the tenant from the `Host` header. Serverless NEGs keep the
original host, so do not add a host rewrite to the load balancer.

The `api` service only accepts traffic from the load balancer
(`--ingress=internal-and-cloud-load-balancing`), so its `run.app` URL returns
404. That keeps `X-Forwarded-For` trustworthy: the load balancer appends the
caller's IP and its own, so the API trusts two hops (`TRUST_PROXY_HOPS=2`) to
rate-limit per caller rather than per load balancer.

`deploy/setup-lb.sh` creates the static IP, Certificate Manager certificate
(DNS authorization) and the load balancer, with HTTP redirected to HTTPS. It is
safe to re-run, and it prints the records to add at your registrar:

```bash
PROJECT_ID=scoreassign REGION=us-west1 bash deploy/setup-lb.sh
```

| Type | Name | Value |
| --- | --- | --- |
| A | `@` | load balancer IP |
| A | `*` | load balancer IP |
| A | `api` | load balancer IP |
| CNAME | `_acme-challenge` | `<id>.authorize.certificatemanager.goog.` (printed by the script) |

Remove any parking or forwarding records for those names. The certificate
becomes `ACTIVE` 15–60 minutes after the records resolve.

## Before charging real money

Billing is behind `BillingProvider` (see `apps/api/src/services/billing.ts`) and
currently runs a stub that activates the plan without taking payment. Add a
provider implementation, set `BILLING_PROVIDER`, and handle its webhooks before
production launch.
