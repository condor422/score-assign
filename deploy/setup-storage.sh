#!/usr/bin/env bash
# One-time setup of the Cloud Storage bucket for song part PDFs and the
# service account the API uses to read and write it. Safe to re-run.
#
#   PROJECT_ID=scoreassign REGION=us-west1 ./deploy/setup-storage.sh
set -euo pipefail

PROJECT_ID="${PROJECT_ID:?set PROJECT_ID}"
REGION="${REGION:-us-west1}"
BUCKET="${BUCKET:-scoreassign-part-pdfs}"
STORAGE_SA_NAME="${STORAGE_SA_NAME:-score-assign-storage}"
RUN_SA_NAME="${RUN_SA_NAME:-score-assign-run}"
SECRET="${SECRET:-gcs-sa-key}"

STORAGE_SA="${STORAGE_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
RUN_SA="${RUN_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID" >/dev/null
# Enabling APIs needs serviceusage permissions; they are usually already on.
gcloud services enable storage.googleapis.com secretmanager.googleapis.com iam.googleapis.com \
  || echo "Could not enable APIs (continuing; enable them in the console if later steps fail)." >&2

if ! gcloud storage buckets describe "gs://${BUCKET}" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://${BUCKET}" \
    --location="$REGION" --uniform-bucket-level-access --public-access-prevention
fi

if ! gcloud iam service-accounts describe "$STORAGE_SA" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$STORAGE_SA_NAME" \
    --display-name="score-assign part PDF storage"
fi

# Object admin on this bucket only, not project-wide.
# A new service account takes a little while to become visible to IAM.
for attempt in 1 2 3 4 5 6; do
  if gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
    --member="serviceAccount:${STORAGE_SA}" --role=roles/storage.objectAdmin >/dev/null; then
    break
  fi
  [ "$attempt" = 6 ] && exit 1
  sleep 10
done

if ! gcloud secrets describe "$SECRET" >/dev/null 2>&1; then
  KEY_FILE="$(mktemp)"
  trap 'rm -f "$KEY_FILE"' EXIT
  gcloud iam service-accounts keys create "$KEY_FILE" --iam-account="$STORAGE_SA"
  gcloud secrets create "$SECRET" --replication-policy=automatic --data-file="$KEY_FILE"
fi

gcloud secrets add-iam-policy-binding "$SECRET" \
  --member="serviceAccount:${RUN_SA}" --role=roles/secretmanager.secretAccessor >/dev/null

echo "Bucket gs://${BUCKET} ready; ${STORAGE_SA} has objectAdmin; key stored in secret ${SECRET}."
