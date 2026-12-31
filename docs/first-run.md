# First run

## The one account

A Postline install has a single owner.

- **In the Mac app** there is no sign-in at all: the app only answers its own
  window.
- **On a server** open `/setup` to create the owner account before you share
  the address. Registration closes as soon as that account exists. Setup then
  asks for the workspace name, time zone, and first publishing channel.

Signing in afterwards takes the password, or a passkey added under
**Settings > Account**. Two-factor sign-in with an authenticator app, and its
recovery codes, are there too.

## If you lose the password

A passkey you added still works. To reset the password or recover from losing
your authenticator and recovery codes, follow the [owner account recovery guide](./account-recovery.md).

## Your first post

1. On a server, choose the built-in **Blog** in setup or select **Connect a network**.
   After connecting, choose **Continue setup** to pick a channel for your first post.
   On Mac, you can start immediately with the built-in **Blog** channel in
   Composer (published articles appear under **Writing** and preview locally at
   `/blog`), or connect a network under **Settings > Channels**.
2. Connect your first external channel under **Settings > Channels**:
   - **Bluesky**, **Mastodon**, and **The Open Times** need no developer app:
     paste a Bluesky app password, Mastodon access token, or Open Times
     publication URL and `ot_...` API token right inside the channel card.
   - For networks that use OAuth (**LinkedIn**, **Threads**, **Instagram**,
     **Reddit**, and **X API**), enter your developer app credentials in
     **Settings > Channels > Your network apps**. Postline encrypts saved app
     secrets at rest (using the macOS login Keychain on Mac or `APP_KEY` on a
     server), so you do not need to edit `.env`. On Mac, **Connect** and
     **Test connection** open consent in your default browser and return to
     Postline's loopback listener automatically.
   See [Connecting networks](./networks/index.md).
3. Write in the composer, pick the channels, and choose **Publish**, or
   schedule the post for later. Each network shows how many characters it
   allows.
4. The Queue lists scheduled posts and what happened to each. Failures name
   the network and its reason; rate limits and short outages are retried
   automatically.

The Mac app, Docker image, and `./buddy dev` start the scheduler. If you run
Postline from source in production, run `./buddy schedule:run` beside the app.
The Queue page says when the scheduler has stopped. On Mac, open
**Settings > Notifications** or **Settings > Permissions** to enable macOS
alerts and **Open at login**.
