# Bluesky

**You need:** your handle and an app password. No developer account.

1. In Bluesky, open **Settings > Privacy and security > App passwords** and
   create one named "Postline". To read and answer direct messages in
   Postline's inbox, tick **Allow access to your direct messages**.
2. In Postline, open **Settings > Channels > Bluesky**, enter your handle
   (`you.bsky.social`, or your own domain) and the app password, and connect.

Accounts on another AT Protocol personal data server (PDS) beyond `bsky.social`
work too: Postline resolves your handle's DID (`/.well-known/atproto-did` or
the public AT Protocol resolver) and reads its `did:plc` or `did:web` document
to talk directly to your HTTPS server. Add a second account by connecting again
with another handle.

- **Limits and link cards:** 300 characters per post, up to four images or one
  MP4 video. When a post includes a URL and has no attached media, Postline
  fetches the page's Open Graph metadata and thumbnail to attach a Bluesky
  external link card automatically. Bluesky shows the attachment in place of a
  link card when both are present.
- **Safe retries:** Each Bluesky post uses a deterministic record key (TID)
  derived from the post and account, so retrying after a network timeout
  recovers the existing record instead of publishing a duplicate.
- **Quotes and content labels:** choose **Bluesky quote and labels** in
  Composer. Paste the link or AT URI of a post whose author allows quoting.
  Separate content labels with commas. In threads, the quote goes on the
  first post and labels apply to every post.
- In **Inbox > Replies and mentions**, choose **Reply** to answer publicly
  from the account that received the item. Postline keeps the reply in the
  original conversation. If delivery needs attention, check Queue.
- **Never** give Postline your account password: an app password can be
  revoked on its own at any time from the same screen.
