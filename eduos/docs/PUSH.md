# Push notifications

EduOS can send a push to the phones people are signed in on (db/214). A push
only ever says "You have a new EduOS notification. Open the EduOS app to read
it." The title, the body and anything about a learner stay in the app.

## Two ways to send

| `NOTIFY_PUSH_ADAPTER` | Who holds the Apple and Google credentials | For |
|---|---|---|
| `native` | this EduOS server (`APNS_*`, `FCM_*`) | the publisher's hosted service, or a district that builds and publishes its own app |
| `relay` | the publisher's relay (`src/push-relay.js`) | self-hosted districts using the published app: they set `PUSH_RELAY_URL` and the `PUSH_RELAY_KEY` the publisher gives them |
| `off` (default), `log` | nobody | no pushes; `log` records that one would have been sent |

Apple and Google only deliver to an app signed with the publisher's
credentials, so a district running the published app can't send directly:
that's what the relay is for. The relay holds no tokens and logs only the
key's name and counts; it sends the fixed text, so a request can't carry any.

### Credentials (native, and the relay)

- Apple: `APNS_KEY_ID`, `APNS_TEAM_ID`, and the `.p8` key as `APNS_PRIVATE_KEY`
  or `APNS_PRIVATE_KEY_FILE`.
- Google: `FCM_SERVICE_ACCOUNT_FILE` (the service account JSON with the
  Firebase Cloud Messaging role), or `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL` and
  `FCM_PRIVATE_KEY`.
- `PUSH_APP_IDS`: the app ids that may register (default `org.eduos.app`).

### Running the relay

```sh
PUSH_RELAY_KEYS="riverside:<32+ random characters>,lakeside:<...>" \
APNS_KEY_ID=... APNS_TEAM_ID=... APNS_PRIVATE_KEY_FILE=AuthKey.p8 \
FCM_SERVICE_ACCOUNT_FILE=service-account.json \
node src/push-relay.js     # PUSH_RELAY_PORT, default 8090; put it behind HTTPS
```

One key per district server, so one can be revoked alone. Each key may send
`PUSH_RELAY_RATE_PER_MINUTE` (600) pushes a minute.

## What the server does

- The app registers the phone after sign-in (`PUT /api/push/devices/:installId`)
  and unregisters it before sign-out (`DELETE`). The install id is random and
  stays on the phone. Signing out stops pushes for that install across all
  districts for the signed-in person.
- A token is live on one install at a time across the whole server: when a
  phone changes hands or the app is reinstalled, the old row stops, so nobody
  gets another person's notices or the same notice twice.
- The dispatcher (`src/notify-dispatch.js`) sends to a person's active phones
  only while their account and district membership are active. Quiet hours
  hold pushes like email and SMS. Phones Apple or Google say no longer exist
  are turned off.
- Tokens are reached only through definer functions; the runtime role can't
  read the table.

## The app and release requirements

The Flutter lifecycle registrar (`lib/core/push.dart`) first checks
`GET /api/push/devices` and does not request or submit a device token unless
the server reports `enabled: true`. The server rejects registration and
retires any existing install registration while the adapter is `off` or
`log`.

**Native token acquisition is not included in this change.** The shipped Flutter
app currently has no concrete `PushTokenSource` wired into `main.dart`. A
release that advertises push must add and configure the publisher-owned
Firebase Messaging/APNs implementation, platform entitlements and service
configuration, then verify registration, token refresh, permission denial,
foreground/background delivery and sign-out on physical iOS and Android
devices. Until that separate integration is complete, treat push as backend
infrastructure only and do not claim native push delivery is available.
