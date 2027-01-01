# Connecting networks

[<span lang="es">Guías de conexión en español</span>](../es/networks/index.md)

Postline posts as you through each network's own API. It has no keys of its
own: for the networks that sign in with OAuth you register a small developer
app of your own and enter its id and secret under **Settings > Channels > Your
network apps**. Saved app secrets are encrypted at rest (using the macOS login
Keychain on Mac or `APP_KEY` on a server) and take precedence over `.env`
variables. That app, its terms and any costs are between you and the network.

On the Mac (macOS 14 or later), you can also use your own
[X browser session](./x.md#browser-session-on-the-mac) to publish posts and
threads, delete posts, import visible mentions into Listening, import visible
X Chat messages into Inbox, or update engagement for posts already in Postline.
You can use that session alongside an API connection.

| Network | What you need | Minutes | Cost |
|---|---|---|---|
| [Bluesky](./bluesky.md) | Your handle and an app password | 1 | Free |
| [Mastodon](./mastodon.md) | Your instance and an access token | 2 | Free |
| [LinkedIn](./linkedin.md) | A LinkedIn developer app | 10 | Free |
| [Threads](./threads.md) | A Meta app with the Threads API | 15 | Free |
| [Instagram](./instagram.md) | A Meta app, a Business or Creator account and a Facebook Page | 20 | Free |
| [Reddit](./reddit.md) | An approved Reddit OAuth app | 10 | Free |
| [The Open Times](./opentimes.md) | Your publication URL and an API token | 1 | Free |
| [X](./x.md) | Sign in through Postline on Mac (macOS 14+), or an optional X developer app with OAuth 2.0 | 1 | Free on Mac (paid API optional) |

The redirect address each OAuth network asks for is shown under **Settings >
Channels > Your network apps**, next to the fields:
`https://<your address>/api/postline/<network>/callback`, where `<network>` is
`twitter` for X. In the Mac app it is a loopback address (`http://127.0.0.1:<port>/...`)
that Postline remembers between launches. If a port conflict ever changes the
displayed address on Mac, update the callback in your developer console before
reconnecting. **Connect** and **Test connection** open consent in your default
browser and return to Postline automatically.

After saving an OAuth developer app, choose **Test connection** and complete the
network's sign-in. A passing test returns you to Channels. Choose **Connect**
on the channel card to enable publishing. The X test includes a profile read
that counts against the workspace's daily read budget.

To disconnect an account later, click the remove (`×`) button beside its handle
on the channel card and confirm in the dialog. Disconnecting clears Postline's
stored credentials for that account while keeping your published posts;
scheduled posts targeting that account will fail until you connect it again.

## What each network can do in Postline

| | Publish | Threads | Images | Delete | Inbox | Listening | Engagement numbers |
|---|---|---|---|---|---|---|---|
| Bluesky | Yes | Yes | Up to 4 | Yes | Yes | Yes | Yes |
| Mastodon | Yes | Yes | Up to 4 | Yes | Yes | Yes | Yes |
| X | Yes | Yes | Up to 4 | Yes | Paid API messaging or visible X Chat import on Mac | API or Mac browser session | Paid API refresh or visible counts from the Mac browser session |
| LinkedIn | Yes | No | Up to 4 | Yes | No | No | With approved scopes |
| Threads | Yes | No | Up to 4 | Up to 100 a day | No | No | With insights access |
| Instagram | Yes, with an image | No | Required, up to 4 | No | No | No | With insights access |
| Reddit | Yes | No | 1 image (up to 20 MB) | Yes | No | No | When metrics read is enabled |
| The Open Times | Yes (long-form articles) | No | Multiple inline images | Yes (via Writing) | No | No | No |

Engagement appears in **Analytics** after Postline receives a measurement for a published post. Bluesky, Mastodon, and Reddit (when metrics read is enabled) counts refresh through the Scheduler. LinkedIn, Threads, and Instagram need the permissions in their setup guides. For X, use the paid **Refresh engagement** action or import counts visible in your Mac browser session. A measured zero is shown as zero. Posts still awaiting a measurement show no count.
