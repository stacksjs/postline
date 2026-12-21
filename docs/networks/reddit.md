# Reddit

**You need:** an approved Reddit OAuth application. Under Reddit's Responsible
Builder Policy, new OAuth apps require approval from Reddit before you receive a
client ID.

1. Request API access and register an OAuth app through Reddit's developer
   approval process (or open [reddit.com/prefs/apps](https://www.reddit.com/prefs/apps)
   for an already-approved app) as a **web app** or **installed app**.
2. Set the app's **redirect uri** to the redirect address shown in Postline's
   **Settings > Channels > Your network apps > Reddit**.
3. Copy the app's **client ID** (shown under the app name) and, for a web app,
   its **secret** into Postline under
   **Settings > Channels > Your network apps > Reddit**. For an installed app,
   turn on **Use a public Reddit app with a client ID only**.
4. Save the app settings, then click **Connect Reddit** in the Reddit channel
   card above and approve the permissions on Reddit.

Postline requests `identity`, `submit`, `read`, `edit`, `history`, and
`mysubreddits` with `duration=permanent` so Postline can renew Reddit's
one-hour access tokens automatically.

- **Subreddits and flairs:** In Composer, open **Reddit options** to choose a
  subreddit (`r/name`) or post to your own profile (`u/username`), pick a text
  or link post, select a subreddit flair when required, and mark posts as NSFW
  or spoiler. Leaving the subreddit blank posts to your own Reddit profile.
- **Limits:** Up to 300 characters for the title, 40,000 characters for text
  posts, and one image per post (JPEG, PNG, or GIF up to 20 MB, uploaded
  directly to Reddit). Multi-post threads are not supported on Reddit.
- **Deleting:** Reddit supports **Cleanup** for both tracked posts and your
  submitted post history.
- **No inbox:** Reddit direct messages are not synced in Postline Inbox.

## Engagement metrics

Turn on **Read engagement metrics** in **Settings > Channels > Your network
apps > Reddit** to refresh post score, comment counts, and crossposts in
Analytics. [Reddit API documentation](https://www.reddit.com/dev/api/).
