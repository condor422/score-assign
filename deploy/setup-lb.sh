#!/usr/bin/env bash
# One-time HTTPS load balancer + wildcard certificate for scoreassign.com.
# Safe to re-run: existing resources are skipped. Run in Cloud Shell:
#   PROJECT_ID=scoreassign REGION=us-west1 bash deploy/setup-lb.sh
set -euo pipefail

PROJECT_ID=${PROJECT_ID:?set PROJECT_ID}
REGION=${REGION:-us-west1}
DOMAIN=${DOMAIN:-scoreassign.com}
API_SERVICE=${API_SERVICE:-score-assign-api}
WEB_SERVICE=${WEB_SERVICE:-score-assign-web}
NAME=score-assign

gcloud config set project "$PROJECT_ID" >/dev/null
gcloud services enable compute.googleapis.com certificatemanager.googleapis.com

# Create a resource only if `describe` fails. Usage: ensure <describe args> -- <create args>
ensure() {
  local describe=() create=()
  while [[ $1 != -- ]]; do describe+=("$1"); shift; done
  shift; create=("$@")
  if gcloud "${describe[@]}" >/dev/null 2>&1; then
    echo "exists: ${describe[*]}"
  else
    gcloud "${create[@]}"
  fi
}

# Static IP for all DNS records
ensure compute addresses describe "$NAME-ip" --global -- \
  compute addresses create "$NAME-ip" --global --ip-version=IPV4

# Wildcard certificate (needs DNS authorization; classic managed certs can't do wildcards)
ensure certificate-manager dns-authorizations describe "$NAME-dns-auth" -- \
  certificate-manager dns-authorizations create "$NAME-dns-auth" --domain="$DOMAIN"
ensure certificate-manager certificates describe "$NAME-cert" -- \
  certificate-manager certificates create "$NAME-cert" \
    --domains="$DOMAIN,*.$DOMAIN" --dns-authorizations="$NAME-dns-auth"
ensure certificate-manager maps describe "$NAME-cert-map" -- \
  certificate-manager maps create "$NAME-cert-map"
ensure certificate-manager maps entries describe "$NAME-root" --map="$NAME-cert-map" -- \
  certificate-manager maps entries create "$NAME-root" --map="$NAME-cert-map" \
    --hostname="$DOMAIN" --certificates="$NAME-cert"
ensure certificate-manager maps entries describe "$NAME-wildcard" --map="$NAME-cert-map" -- \
  certificate-manager maps entries create "$NAME-wildcard" --map="$NAME-cert-map" \
    --hostname="*.$DOMAIN" --certificates="$NAME-cert"

# Serverless NEG + backend service per Cloud Run service. Serverless NEGs keep
# the original Host header, which the API needs to resolve the tenant.
for svc in api web; do
  run_service=$API_SERVICE
  [[ $svc == web ]] && run_service=$WEB_SERVICE
  ensure compute network-endpoint-groups describe "$NAME-$svc-neg" --region="$REGION" -- \
    compute network-endpoint-groups create "$NAME-$svc-neg" --region="$REGION" \
      --network-endpoint-type=serverless --cloud-run-service="$run_service"
  ensure compute backend-services describe "$NAME-$svc-backend" --global -- \
    compute backend-services create "$NAME-$svc-backend" --global \
      --load-balancing-scheme=EXTERNAL_MANAGED
  if ! gcloud compute backend-services describe "$NAME-$svc-backend" --global \
      --format='value(backends[].group)' | grep -q "$NAME-$svc-neg"; then
    gcloud compute backend-services add-backend "$NAME-$svc-backend" --global \
      --network-endpoint-group="$NAME-$svc-neg" --network-endpoint-group-region="$REGION"
  fi
done

# /api/* -> api, everything else -> web, for the root domain and every subdomain
ensure compute url-maps describe "$NAME-lb" --global -- \
  compute url-maps create "$NAME-lb" --global --default-service="$NAME-web-backend"
if ! gcloud compute url-maps describe "$NAME-lb" --global \
    --format='value(pathMatchers[].name)' | grep -q routes; then
  gcloud compute url-maps add-path-matcher "$NAME-lb" --global \
    --path-matcher-name=routes --default-service="$NAME-web-backend" \
    --path-rules="/api/*=$NAME-api-backend" --new-hosts="$DOMAIN,*.$DOMAIN"
fi

ensure compute target-https-proxies describe "$NAME-https-proxy" --global -- \
  compute target-https-proxies create "$NAME-https-proxy" --global \
    --url-map="$NAME-lb" --certificate-map="$NAME-cert-map"
ensure compute forwarding-rules describe "$NAME-https" --global -- \
  compute forwarding-rules create "$NAME-https" --global \
    --load-balancing-scheme=EXTERNAL_MANAGED --address="$NAME-ip" \
    --target-https-proxy="$NAME-https-proxy" --ports=443

# Redirect http:// to https://
if ! gcloud compute url-maps describe "$NAME-http-redirect" --global >/dev/null 2>&1; then
  gcloud compute url-maps import "$NAME-http-redirect" --global --quiet <<YAML
name: $NAME-http-redirect
defaultUrlRedirect:
  httpsRedirect: true
  redirectResponseCode: MOVED_PERMANENTLY_DEFAULT
YAML
fi
ensure compute target-http-proxies describe "$NAME-http-proxy" --global -- \
  compute target-http-proxies create "$NAME-http-proxy" --global --url-map="$NAME-http-redirect"
ensure compute forwarding-rules describe "$NAME-http" --global -- \
  compute forwarding-rules create "$NAME-http" --global \
    --load-balancing-scheme=EXTERNAL_MANAGED --address="$NAME-ip" \
    --target-http-proxy="$NAME-http-proxy" --ports=80

IP=$(gcloud compute addresses describe "$NAME-ip" --global --format='value(address)')
read -r AUTH_NAME AUTH_VALUE < <(gcloud certificate-manager dns-authorizations describe \
  "$NAME-dns-auth" --format='value(dnsResourceRecord.name,dnsResourceRecord.data)')

echo
echo "Add these records at your DNS provider for $DOMAIN:"
echo
printf '  %-6s %-22s %s\n' Type Name Value \
  A '@' "$IP" \
  A '*' "$IP" \
  A api "$IP" \
  CNAME "${AUTH_NAME%."$DOMAIN".}" "$AUTH_VALUE"
echo
echo "The certificate is issued 15-60 minutes after the records resolve. Check with:"
echo "  gcloud certificate-manager certificates describe $NAME-cert --format='value(managed.state)'"
