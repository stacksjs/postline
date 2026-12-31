# LinkedIn

**You need:** a LinkedIn developer app, which LinkedIn requires to be linked
to a LinkedIn Page you manage. Free.

1. Open [linkedin.com/developers/apps](https://www.linkedin.com/developers/apps)
   and create an app, linked to a Page you manage (any Page; it only vouches
   for the app).
2. Under **Products**, add both **Sign In with LinkedIn using OpenID Connect**
   and **Share on LinkedIn** so both appear under **Added products** (both are
   granted at once; omitting either causes LinkedIn to reject the scopes).
3. Under **Auth > OAuth 2.0 settings > Authorized redirect URLs for your app**,
   add the exact redirect address shown in Postline under
   **Settings > Channels > Your network apps > LinkedIn** and click **Update**.
   The scheme, host, port, and `/api/postline/linkedin/callback` path must
   match exactly (works with both a hosted HTTPS address and the Mac app's
   loopback address), or LinkedIn rejects consent with a `redirect_uri`
   mismatch error. If LinkedIn has also enabled native PKCE for your app on
   Mac, you can use the loopback address without a client secret.
4. In **Settings > Channels > Your network apps > LinkedIn**, enter the
   **Client ID** and **Primary Client Secret** (or, with LinkedIn native PKCE
   enabled on Mac, select **Use LinkedIn native sign-in with a client ID only**
   and leave the secret blank). Save and choose **Connect LinkedIn**.

Postline asks for `openid`, `profile` and `w_member_social`: who you are, and
permission to post as you.

On Mac, sign-in opens your default browser and returns to Postline's loopback
listener automatically. To renew a connection, connect again in Channels.
[LinkedIn's native OAuth instructions](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow-native).

## Posting as a company Page

Add the **Community Management API** product to the same app (LinkedIn reviews
this one), then tick **Also connect the company Pages I administer** before
connecting. Postline then also asks for `w_organization_social` and
`r_organization_admin`, and adds an account for each Page you can post for.
Without that product LinkedIn refuses the whole sign-in, which is why it is
off unless you turn it on.

- **API version:** Postline sends LinkedIn's versioned REST API header
  (`202611` by default, overrideable with `LINKEDIN_API_VERSION`). Retired or
  malformed overrides fall back to the current pinned version automatically.
- **Limits and hashtags:** 3,000 characters, up to four images. Hashtags such
  as `#opensource` stay clickable LinkedIn hashtags, while standalone `#`
  characters (such as `issue #4` or `C#`) and LinkedIn reserved punctuation are
  escaped automatically.
- **Sign-ins expire** after 60 days unless LinkedIn has enrolled your app in
  refresh tokens; Postline says when an account needs connecting again.
- Cleanup can delete posts Postline published; listing older history needs a
  partner permission LinkedIn grants rarely.

## Engagement metrics

With company Pages enabled, **Read engagement metrics** requests `r_organization_social_feed`. Without company Pages, it requests `r_member_social_feed`, which LinkedIn grants to select developers. Enable the setting after your app has the matching scope, then reconnect.
[Provider documentation](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/social-metadata-api).

## First comments

In Composer, select LinkedIn and open **First comments**. Postline sends the
comment after the first post goes live, using the same LinkedIn member or
company Page. A refused comment can be retried from **Queue > Needs attention**.
If delivery is uncertain, check the published post for the comment.
[LinkedIn comments API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api#create-a-comment)
