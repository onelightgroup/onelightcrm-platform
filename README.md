# OneLightCRM platform

The server image behind OneLightCRM's CRMs: [Twenty](https://github.com/twentyhq/twenty)'s released
image, unchanged in what it does, with OneLightCRM's branding, the client's name where its people
see one, and every call to Twenty's own services switched off. This repository is the complete source of what we change; Twenty's own
source is at the version named in [VERSION](VERSION).

## What changes

- The name: wherever Twenty named itself to users (page title, link previews, app manifest, every
  translation of the web app, emails and server messages in all languages, the AI chat's and
  agents' prompts, the MCP server's name, instructions and card) it is the client's, `BRAND_NAME`
  in the server's and worker's environment (up to 40 letters, digits, spaces, dots and hyphens),
  or OneLightCRM without it. The client's logo is a file (`logo.png`, `.svg`, `.jpg` or `.webp`
  mounted at `/app/brand/client`), put among the web app's assets under a name of its content and
  served by the instance, or else `BRAND_LOGO` (an https address): the tab's icon
  from the first paint on, and where the web app shows one before the workspace's is loaded (the
  sign-in page, the sidebar), so nothing flashes; without it ours stands in. [runtime.cjs](runtime.cjs) writes it in when Twenty starts, from
  copies the build keeps with a placeholder.
- Two-factor sign-in: an authenticator app names the account "<workspace> CRM" (one owner signs
  in to every client's), `BRAND_NAME` without a workspace name.
- Ours: the icons and the sign-in page's logo (beside the workspace's), the privacy and terms
  links, help links, the workspace logo placeholder, the email footer, and the MCP card's website,
  source and registry name.
- Emails (invitations, verification, password resets): our logo on top, the client's name in the
  text, our footer.
- Nothing goes to Twenty: telemetry and the marketplace catalog are off, company logos come from
  the instance itself (`/s/icons/<domain>`, a route of OneLightCRM's enrichment module) instead of
  Twenty's icon service, and the help search (which sent questions to Twenty's
  documentation server) is gone from the AI chat and from MCP.

A mailbox connected at the address of one of the workspace's shared inboxes (an email group: a
team's info@, its Gmail connected too) is the team's, as the inbox is: every member writes from it,
so what people write is in that mailbox's Sent, while its owner alone manages it. Twenty makes a
Google, Microsoft or IMAP mailbox its owner's and has no way to share one, though its checks read
nothing but that setting (its scope), so [shared-mailboxes.cjs](shared-mailboxes.cjs) sets it in
the server, at start and every minute after. The composer then sends from the mailbox rather than
the inbox at the same address (its From lists the address once, and took the first account at it),
and a reply in a thread from the mailbox that has the thread's last message. A conversation
stays one thread whichever way its mail came in: Twenty looked for a new email's thread among its
own channel's mail alone, so an email the inbox got first, in a conversation the mailbox had
brought until then (one from before the inbox, or one we started from the mailbox), opened a
thread of its own, and the answer from the mailbox went on in the other. An email the inbox (or an
IMAP mailbox) gets whose thread its channel doesn't know joins the thread of the conversation's
first email (its References) when the CRM has it. A customer's photos stay with their email: Twenty
left out every image it took for part of an email's design (inline, or with a Content-ID), as
phones send photos; only a small one (under 16 KB, an icon of a signature) is left out now.

What has been read is the same in Gmail and the CRM's Inbox (OneLightCRM's next-actions module, its
own read marks), both ways, where `GMAIL_READ_SYNC` is true: a conversation opened or answered in the
CRM is read in Gmail, one read in Gmail is read in the CRM, one marked unread in either is unread in
the other. Twenty connects Gmail to read and send alone, so a reply from the CRM left the email
unread in Gmail: there it asks Google for the permission to change a message's labels too, and
[gmail-read-marks.cjs](gmail-read-marks.cjs), in the server, keeps the two in step every 30 seconds
for mailboxes connected with it, from the Inbox's first day on (one server at a time, where an
instance runs several). A mailbox connected before keeps
working; its owner is asked to reconnect it with Twenty's own banner (its wording, meant for email
aliases, now fits both). A mailbox shared with the team and a shared inbox at its address are one
mailbox: the emails only the inbox brought (Gmail's Updates and Promotions tabs, which Twenty
doesn't import from Gmail, and spam) are found in Gmail by their Message-ID and kept in step too, and
a conversation Gmail holds in its trash or spam leaves the Inbox until another email comes (Twenty
keeps an email moved to the trash until it lists the mailbox anew).

The workspace menu has no "Open records in": where records open is set for the client, on every
object, Twenty's own too (the server answers with the workspace's setting instead of the one under
it). A related record's card (a person's company) doesn't unfold into all of its fields: its
name opens its page, where the client's layout shows what matters. Settings has no Documentation
entry: Twenty's user guide is written for workspace admins, and clients aren't. Appearance has no
"Salesfarce", the parody theme Twenty offers everyone with an Enterprise badge. The workspace menu is
gone (theme and log out are in Settings; members are ours, invited from the owner account): the
sidebar keeps the workspace's logo and name, no longer a button (no hover, no hand), and its
logo is the client's when there is one: the workspace's comes at a new address every
session, and its initial showed until it loaded. A page left open past its
application token's life (30 minutes) that loads a component's new code (after a release) reloads
once, with a fresh token, instead of showing a 401. Replying to an email, a long reply scrolls in
its box (it ran past the side panel, its end out of sight and over its attachments), and what one
writes is kept in the browser for the message it answers until it's sent or emptied (a month at
most): a reload, or the side panel opened as a page, no longer loses it.

The AI chat lists people's own conversations, not the work of OneLightCRM's agents. Every run an
application's code starts (a reply drafted to an email, an event's announcement looked for) opened
a conversation that no one owned and every member saw under Recent, hundreds of them in a busy
CRM. Such a conversation is private now and shared with no one, as a person's own chat is private
to them; one a person starts themselves (an agent tested in Settings) is theirs.

The menu marks its links to OneLightCRM's pages: the Inbox shows how many conversations are
unread, Today a dot for what came since one last opened it. Twenty draws no counts on its menu and
lets no app, so [menu-badges.js](menu-badges.js), in the web app's page, asks a route of
OneLightCRM's next-actions module (`/s/menu-badges`, as the person signed in) every minute while
the tab is in sight, on opening a page and a moment after a click on one of those pages, and draws
what it answers; without the module it asks nothing more. A page that counts for itself says so in
its markup (`data-olcrm-count`, `data-olcrm-title`): while it's open its link shows that, as it
changes, so the menu and the page agree. A page that marks what it showed (`data-olcrm-seen`, the
newest time among what it drew) has it sent with the next ask, so what came later stays marked.

Every file of the web app this changes, and every file that names one, gets a name of its own
(`…-olcrm<n>.js`): browsers keep files by name, and under Twenty's they'd go on running the
unchanged one.

Settings pages only workspace admins see keep Twenty's wording.

[brand.mjs](brand.mjs) makes the changes, each rule expecting the exact number of places it
changes; [icons.mjs](icons.mjs) draws the icons from [assets/logo.svg](assets/logo.svg);
[brand.json](brand.json) holds our name and links; [runtime.cjs](runtime.cjs) puts the client's
name in.

## Build

```sh
docker build --build-arg TWENTY_VERSION="$(sed 's/-olcrm.*//' VERSION)" -t ghcr.io/onelightgroup/onelightcrm-platform:"$(cat VERSION)" .
docker run -e BRAND_NAME="Acme CRM" -e BRAND_LOGO=https://acme.example/logo.png …   # the client's name and logo
```

CI builds `VERSION` (`<Twenty version>-olcrm.<n>`) on every push to `main` and publishes it once,
as `ghcr.io/onelightgroup/onelightcrm-platform:<VERSION>`.

## Upgrading Twenty

Set the new Twenty version in `VERSION`, the only place it's written, restart the count at
`-olcrm.1`, and build. A rule whose matches changed fails the build with its name: look
at that place in the new version and update the rule.

## Licence

Twenty is licensed under the GNU Affero General Public License v3 (with some files under its own
enterprise licence, which we neither change nor enable). This work, a modification of it, is
licensed under the [AGPL-3.0](LICENSE) as well. Modified by OneLightCRM, first on 2026-10-27.
