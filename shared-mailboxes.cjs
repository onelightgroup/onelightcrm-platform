// A mailbox connected at the address of one of the workspace's shared inboxes (Twenty's email
// group: client.yaml inboxes:) is the team's, as the inbox is: its scope WORKSPACE, so every member
// writes from it (the composer's From, Today) and what they send is in that mailbox's Sent. Twenty
// makes a Google, Microsoft or IMAP mailbox its owner's alone (USER) and has no way to share one;
// its checks read the scope alone (who may send from it, who sees it among their accounts), while
// managing it stays its owner's. So the server sets it, at start and every minute after, whichever
// of the two came first. Required by Twenty's server (main.js) after runtime.cjs; it never stops
// Twenty from starting, and says once what went wrong.
const { join } = require('node:path');

const EVERY = 60_000;
const SHARE = `UPDATE core."connectedAccount" AS mailbox SET scope = 'WORKSPACE'
  WHERE mailbox.provider IN ('google', 'microsoft', 'imap_smtp_caldav') AND mailbox.scope = 'USER'
    AND mailbox."archivedAt" IS NULL
    AND EXISTS (SELECT 1 FROM core."connectedAccount" AS inbox
      WHERE inbox."workspaceId" = mailbox."workspaceId" AND inbox.provider = 'email_group'
        AND inbox."archivedAt" IS NULL AND lower(inbox.handle) = lower(mailbox.handle))
  RETURNING mailbox.handle, mailbox."workspaceId"`;

let said = '';
const say = (message) => {
  if (message === said) return;
  said = message;
  console.error(`shared mailboxes: ${message}`);
};

const share = async (Client) => {
  const client = new Client({ connectionString: process.env.PG_DATABASE_URL });
  try {
    await client.connect();
    const { rows } = await client.query(SHARE);
    for (const row of rows) console.log(`shared mailboxes: ${row.handle} is the team's now (workspace ${row.workspaceId})`);
    said = '';
  } catch (error) {
    say(error instanceof Error ? error.message : String(error));
  } finally {
    await client.end().catch(() => {});
  }
};

try {
  if (!process.env.PG_DATABASE_URL) throw new Error('no PG_DATABASE_URL');
  const { Client } = require(require.resolve('pg', { paths: [join(__dirname, '..', 'packages', 'twenty-server')] }));
  // the database may come up after the server: the first try a little later
  setTimeout(() => share(Client), 10_000).unref();
  setInterval(() => share(Client), EVERY).unref();
} catch (error) {
  say(`off: ${error instanceof Error ? error.message : error}`);
}
