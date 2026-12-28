#!/usr/bin/env bash
# INF-03: the certificate for the rehearsal's test sign-in provider. Writes
# .staging-idp/ (and fails if it exists). The authority covers idp.localhost only
# and its private key is deleted once it has signed, so it can sign nothing else.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir .staging-idp
cd .staging-idp
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 90 \
  -keyout ca.key -out ca.crt -subj "/CN=EduOS rehearsal sign-in CA" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign" \
  -addext "nameConstraints=critical,permitted;DNS:idp.localhost"
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout idp.key -out idp.csr -subj "/CN=idp.localhost"
printf '%s\n' "subjectAltName=DNS:idp.localhost" "basicConstraints=critical,CA:FALSE" \
  "keyUsage=critical,digitalSignature" "extendedKeyUsage=serverAuth" "authorityKeyIdentifier=keyid" > idp.ext
openssl x509 -req -in idp.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 90 -extfile idp.ext -out idp.crt
rm ca.key ca.srl idp.csr idp.ext
chmod 644 ca.crt # the app container reads it as a non-root user
echo "Trust $PWD/ca.crt in the test browser."
