# The Open Times

**You need:** an Open Times publication (on [theopentimes.org](https://theopentimes.org)
or self-hosted) and an API token for that publication. No OAuth developer app is
needed.

1. Sign in to your Open Times publication and open **Settings > API tokens**
   (or **Publication > API tokens**).
2. Enter a token name (for example, `Postline Mac`), choose an expiration, and
   select **Create Token**. Copy the `ot_...` token immediately because it is
   shown only once. On a self-hosted Open Times instance you can also mint a
   token with `./buddy ot:token:create`.
3. In Postline, open **Settings > Channels > The Open Times**, expand
   **Manage The Open Times**, and enter your **Open Times site URL** (use the
   final HTTPS URL without redirects, for example `https://theopentimes.org`)
   and **Open Times API token**.
4. Click **Connect The Open Times**. You can connect multiple publications and
   choose which one is the default.

- **Publishing:** Select **The Open Times** in Composer to write with the
  long-form editor, set a post title, attach images, and optionally choose
  audience (free or paid), tags, and email subscriber delivery under
  **The Open Times options**.
- **Crossposting:** Select **The Open Times** alongside X, Bluesky, LinkedIn,
  Threads, Mastodon, or Reddit to publish your long-form article and social
  announcement in one action.
- **Managing posts:** Published Open Times articles also appear in **Writing**,
  where you can edit, unpublish, republish, delete, or sync existing local Blog
  posts to The Open Times.
