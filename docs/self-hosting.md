# Running Postline on a server

The Mac app is the simplest way to run Postline: it needs no server, no
domain and no certificate. Run it on a server when you want it reachable from
more than one machine, or running while your Mac sleeps.

## Run with Docker

From a Postline checkout, start the workspace and its ClamAV scanner with
Docker Compose. Allow at least 3 GiB of memory for ClamAV in addition to
Postline's needs.

```bash
docker compose -f cloud/compose.yml up --build --detach
```

Open <http://localhost:3000> to create the workspace account. The Postline
container runs the web server, API and scheduler and applies migrations on
startup. ClamAV loads signed definitions, updates them in its own volume and
scans attachments through a shared Unix socket. Postline refuses new attachments
while the scanner is unavailable.

The `postline-data` volume holds SQLite, media, published Blog Markdown, and
the application key. If you already run the standalone `postline` container,
stop it before starting Compose, which uses the same volume. Set
`POSTLINE_DATA_VOLUME` to reuse a volume with a different name. For a restored
workspace, put the original key in the volume as `app-key` before the first
start. Run one Postline container per workspace volume so one scheduler owns
the queue.

For remote access, set `APP_URL` to your public HTTPS address when running
Compose. The port binds to loopback for a local reverse proxy that handles TLS.
Set `POSTLINE_PORT` if port 3000 is already in use. Use the
[owner recovery guide](./account-recovery.md) if you lose access to the account.

## Run from source

Follow the [README setup commands](https://github.com/stacksjs/postline#getting-started)
to install dependencies, generate an application key, and apply migrations.
In `.env`, set `APP_ENV=production`, `DEBUG=false`, and `APP_URL` to the HTTPS
address where people will open Postline. Set `PORT_API=3008` so the web server
can find the API. Production startup checks that the application key is usable.
Use the same `.env` and workspace database for each process. Restore the original
key when moving an existing workspace.

Build the shared workspace stylesheet for your configured language. Pass `es`
instead of `en` if the workspace uses Spanish. Rebuild it from the new source
after each upgrade. The Docker image builds and includes both languages.

```bash
bun scripts/build-workspace-styles.ts en
```

Start each command in its own service so it can restart after a reboot.

```bash
POSTLINE_WORKSPACE_CSS_DIR=storage/framework/dist-workspace-css ./buddy serve
```

```bash
./buddy serve:api --port 3008
```

```bash
./buddy schedule:run
```

Route public traffic to the web server on port `3000` and keep the API port
private. The Queue and Activity pages report whether the scheduler is running.

## Scan uploaded media

For a source install or an externally managed scanner, run a Guardian or
ClamAV daemon on the host with signatures kept up to date.
Set `ZAVD_SOCKET` for Guardian or `CLAMD_SOCKET` for ClamAV to the daemon's
private Unix socket. Postline uses Guardian when both are set. Give the
Postline service account permission to connect to that socket. For Docker, bind
mount the socket's directory read-only and use its path inside the container.

For ClamAV, keep `StreamMaxLength`, `MaxFileSize`, and `MaxScanSize` at or
above Postline's 40 MiB maximum attachment size. Set `AlertExceedsMax yes`
in `clamd.conf` so Postline refuses files that exceed the daemon's file,
scan, or recursion limits.

See [ClamAV's configuration guide](https://docs.clamav.net/manual/Usage/Configuration.html)
for the daemon and signature updater setup.

With neither socket set, Stacks discovers local scanners automatically.
In production, Postline refuses new attachments if the configured scanner
is unavailable or discovery cannot find one.

## The address it answers on

Set `APP_URL` to the address people type, for example
`APP_URL=https://postline.example.com`. Postline uses it for links in emails, for the
redirect addresses you give each network, and to decide how the sign-in
cookie is sent.

## HTTPS is required beyond your own machine

When `APP_URL` is anything other than `localhost` or `127.0.0.1`, the sign-in
cookie is marked `Secure`, so browsers only send it over HTTPS. On plain
`http://` the sign-in appears to work and the next page asks you to sign in
again.

This is deliberate, and there is no switch to turn it off: the cookie is the
whole session, and on plain HTTP anyone on the same network can read it and
use it. Passkeys refuse plain HTTP for the same reason.

### On a local network

A Postline on a home server or a NAS, reached as `postline.lan` or
`192.168.1.20`, still needs HTTPS. Two ways that take a few minutes:

- **Tailscale.** On the machine running Postline, `tailscale serve --bg 3000`
  gives it an HTTPS address on your tailnet, such as
  `https://postline.your-tailnet.ts.net`, with a certificate every device on
  the tailnet trusts. Set `APP_URL` to that address.
- **A reverse proxy with its own certificate authority.** [Caddy](https://caddyserver.com)
  with `tls internal` serves Postline over HTTPS and issues the certificate
  itself:

  ```
  postline.lan {
    tls internal
    reverse_proxy 127.0.0.1:3000
  }
  ```

  Each device that opens Postline has to trust Caddy's root certificate once
  (`caddy trust` on the server prints where it is).

If the browser reaches Postline at an address other than `APP_URL`, set
`PASSKEY_ORIGIN` to the address it shows, or passkeys will be refused.

### On the internet

Use a domain you own and a certificate from Let's Encrypt. Caddy does both
with one line per site:

```
postline.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

## Workspace language

Set `POSTLINE_WORKSPACE_LOCALE=es` for Spanish navigation, page headings, the
command palette, the Queue, Activity, the Bluesky Timeline, and Blog
management. The Queue includes search, the calendar, posting slots, draft
feeds, and recurring posts. Activity includes send filters and background job
status. Composer uses Spanish for its publishing controls, submission
confirmations, and validation for threads and network options. Channels uses
the [Spanish setup guides](./es/networks/index.md) for all eight channels.
English is the default. Set the same value when building and serving the frontend.

## What else to set

See [Back up and restore a Postline server](recovery.md) for encrypted off-site
recovery of your database, media, and application key.

| Variable | Why |
|---|---|
| `APP_KEY` | Encrypts network tokens, in-app OAuth app secrets (**Settings > Channels > Your network apps**), and AI keys in the database. Back it up with the database: without it every account and saved app secret must be re-entered |
| `MAIL_MAILER` and its settings | So alerts reach you by email. Without a mailer they stay in the app |
| `POSTLINE_ALERT_WEBHOOK_URL` | Alerts to Slack, Discord or your own service |
| `POSTLINE_POST_WEBHOOK_URL`, `POSTLINE_POST_WEBHOOK_SECRET` | Signed post events delivered by the scheduler. See [automation](automation.md#outgoing-webhooks). |

See the [environment reference](environment.md) for storage, scheduling, and
backup settings and a link to the full `.env.example` template.
