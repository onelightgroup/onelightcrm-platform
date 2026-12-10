// What has been read, kept in step between Gmail and the CRM's Inbox (OneLightCRM's next-actions
// module), both ways: a conversation opened or answered in the CRM is read in Gmail, one read in
// Gmail is read in the CRM, and marking one unread in either marks it so in the other. Twenty
// connects Gmail to read and send, never to change a message, so a reply from the CRM left the
// email unread in Gmail; and the CRM keeps read marks of its own (the module's, in the app's store:
// `inbox-read` the team's, for a mailbox shared with the workspace; `inbox-read-own:<member>` a
// person's, for their own mailbox; each { since, read: { <thread>: <read up to> | '' unread } }).
//
// Where GMAIL_READ_SYNC is true, for a mailbox connected with Gmail's modify permission, which
// Twenty asks for there (brand.mjs); one connected without it gets Twenty's own banner asking its
// owner to reconnect, once. Reconnecting keeps the mailbox and its mail.
// From the Inbox's first day (`since`) on, and only once that mailbox's marks exist (someone has
// opened the Inbox): the CRM has no say on what came before. Every 30 seconds, in the server:
// - Gmail's changes since last time (its history): marked unread there is unread here, read there
//   is read here up to that email; and Gmail's unread emails, known from a full list at start
//   and kept with that history.
// - Then the two agree, conversation by conversation, over their emails in that mailbox: one
//   marked unread here gets its latest email unread in Gmail; their emails the CRM reads as read
//   (opened up to them, or answered after) are read in Gmail; and when all their emails the CRM
//   reads as unread are read in Gmail (read there before the CRM had them), it's read here too.
//   Emails of the team's are left as Gmail has them.
// - A mailbox shared with the workspace and a shared inbox at its address are one mailbox: the inbox
//   brings every email at once, Gmail's tabs and spam too, where Twenty imports from Gmail only what
//   is outside its Promotions, Social, Forums and Updates tabs, and drops an email moved to the
//   trash only at its next full sync (a reconnect). The emails only the inbox has are found in Gmail
//   by their Message-ID, a few a time, and kept in step as the mailbox's own.
// - A conversation whose emails are all in Gmail's trash or spam (or deleted for good) is gone from
//   the Inbox (the marks' `gone`: { <thread>: <its latest email's time> }) until another email
//   comes, and back if they leave the trash.
// The CRM's mark is written as the module writes it (the module's own write, at the same moment,
// may undo it, as two people's marks may). It never stops Twenty from starting, and says once
// what went wrong. One server does it at a time (a lock in the database). Required by Twenty's
// server (main.js) after runtime.cjs; `node gmail-read-marks.cjs` runs it once (tests:
// OLCRM_GMAIL_API_URL, OLCRM_GOOGLE_TOKEN_URL).
const { join } = require('node:path');

const SERVER = join(__dirname, '..', 'packages', 'twenty-server');
const MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
const GMAIL = `${(process.env.OLCRM_GMAIL_API_URL || 'https://gmail.googleapis.com').replace(/\/$/, '')}/gmail/v1/users/me`;
const TOKEN_URL = process.env.OLCRM_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const EVERY = 30_000;
// Twenty's banner for an account its owner should reconnect (the web app's wording is ours,
// brand.mjs): the other one says the sync was lost
const BANNER = 'ACCOUNTS_TO_RECONNECT_EMAIL_ALIASES';
// the sidecar's own state, by mailbox, beside the module's marks
const stateKey = (accountId) => `olcrm-gmail-read:${accountId}`;
// at most so many of Gmail's unread emails are known (a full list, at start)
const MOST_UNREAD = 20_000;
// emails Gmail brought in after the full list are known from its history; forgotten after a day
const KNOWN_MS = 24 * 60 * 60 * 1000;

// in Gmail's trash or spam: gone, as one deleted for good
const GONE_LABELS = ['TRASH', 'SPAM'];
const isGone = (labels) => labels.some((label) => GONE_LABELS.includes(label));
// an email only another way in brought, found in Gmail and deleted there for good since
const DELETED = '-';
// so many of those looked up in Gmail at most each time (two requests, 10 of Gmail's quota units,
// each); one not found yet, again after a while (a day once it's a day old)
const LOOKUPS = 20;
const RETRY_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// gone looked for over so many days at least (Gmail empties its trash and spam after 30), read
// marks only from the Inbox's first day
const GONE_DAYS = 30;

let said = new Map();
const say = (key, message) => {
  if (said.get(key) === message) return;
  said.set(key, message);
  console.error(`gmail read marks: ${message}`);
};
// what went wrong is over: said once, if it was said
const tell = (key, message) => {
  if (said.has(key) && message) console.log(`gmail read marks: ${message}`);
  said.delete(key);
};
const latest = (...values) => values.filter((value) => typeof value === 'string' && value).sort().pop() ?? '';
const iso = (value) => (value instanceof Date ? value.toISOString() : String(value));

// tokens as Twenty keeps them (encrypted with its key, for the workspace)
let secrets;
const decrypt = (value, workspaceId) => {
  if (!value) return null;
  if (!secrets) {
    const { SecretEncryptionService } = require(join(SERVER, 'dist/engine/core-modules/secret-encryption/secret-encryption.service.js'));
    secrets = new SecretEncryptionService({ get: (key) => process.env[key] });
  }
  return secrets.decryptVersionedOrThrow(value, { workspaceId });
};

// a working access token: Twenty's while it lasts, else one we ask Google for with its refresh token
const tokens = new Map();
const tokenOf = async (account, fresh) => {
  const kept = tokens.get(account.id);
  if (!fresh && kept && kept.until > Date.now()) return kept.token;
  if (!fresh && !kept) {
    const until = account.accessTokenExpiresAt ? new Date(account.accessTokenExpiresAt).getTime() - 60_000 : Date.now() + 5 * 60_000;
    const token = decrypt(account.accessToken, account.workspaceId);
    if (token && until > Date.now()) {
      tokens.set(account.id, { token, until });
      return token;
    }
  }
  const refresh = decrypt(account.refreshToken, account.workspaceId);
  if (!refresh) throw new Error(`${account.handle}: no refresh token`);
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ client_id: process.env.AUTH_GOOGLE_CLIENT_ID ?? '', client_secret: process.env.AUTH_GOOGLE_CLIENT_SECRET ?? '', refresh_token: refresh, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(20_000),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok || !answer.access_token) throw new Error(`${account.handle}: Google gave no token (${response.status} ${answer.error ?? ''})`);
  tokens.set(account.id, { token: answer.access_token, until: Date.now() + (Number(answer.expires_in) || 3600) * 1000 - 60_000 });
  return answer.access_token;
};

const gmail = async (account, path, init = {}) => {
  for (let attempt = 0; ; attempt += 1) {
    const token = await tokenOf(account, attempt > 0);
    const response = await fetch(`${GMAIL}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 401 && attempt === 0) continue;
    if (!response.ok) {
      const error = new Error(`${account.handle}: Gmail ${path.split('?')[0]} ${response.status} ${(await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400)}`);
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json().catch(() => null);
  }
};
// an email gone from Gmail meanwhile fails the whole batch: then one by one, without it
const modify = async (account, ids, change) => {
  for (let i = 0; i < ids.length; i += 1000) {
    const batch = ids.slice(i, i + 1000);
    try {
      await gmail(account, '/messages/batchModify', { method: 'POST', body: JSON.stringify({ ids: batch, ...change }) });
    } catch (error) {
      if (![400, 404].includes(error.status)) throw error;
      for (const id of batch) {
        await gmail(account, `/messages/${encodeURIComponent(id)}/modify`, { method: 'POST', body: JSON.stringify(change) })
          .catch((failure) => { if (![400, 404].includes(failure.status)) throw failure; });
      }
    }
  }
};

// Gmail's unread emails, by mailbox: since when (Twenty's import time) they're all known, and the
// emails its history brought in after that
const mirrors = new Map();

const stateOf = async (db, account, applicationId) => {
  const { rows } = await db.query(`SELECT id, value FROM core."keyValuePair" WHERE "workspaceId" = $1 AND key = $2 AND "userId" IS NULL LIMIT 1`, [account.workspaceId, stateKey(account.id)]);
  if (rows[0]) return { id: rows[0].id, value: rows[0].value ?? {} };
  const created = await db.query(`INSERT INTO core."keyValuePair" (key, value, type, "workspaceId", "applicationId") VALUES ($1, '{}'::jsonb, 'APPLICATION_VARIABLE', $2, $3) RETURNING id`,
    [stateKey(account.id), account.workspaceId, applicationId]);
  return { id: created.rows[0].id, value: {} };
};
const saveState = (db, state) => db.query(`UPDATE core."keyValuePair" SET value = $2::jsonb, "updatedAt" = now() WHERE id = $1`, [state.id, JSON.stringify(state.value)]);

// Twenty's banner for the owner: reconnect, which asks Google for the modify permission
const askToReconnect = async (db, account) => {
  const { rows } = await db.query(`SELECT id, value FROM core."keyValuePair" WHERE key = $1 AND "userId" = $2 AND "workspaceId" = $3`, [BANNER, account.userId, account.workspaceId]);
  if (rows[0]) {
    const list = Array.isArray(rows[0].value) ? rows[0].value : [];
    if (!list.includes(account.id)) await db.query(`UPDATE core."keyValuePair" SET value = $2::jsonb, "updatedAt" = now() WHERE id = $1`, [rows[0].id, JSON.stringify([...list, account.id])]);
  } else {
    await db.query(`INSERT INTO core."keyValuePair" (key, value, type, "userId", "workspaceId") VALUES ($1, $2::jsonb, 'USER_VARIABLE', $3, $4)`, [BANNER, JSON.stringify([account.id]), account.userId, account.workspaceId]);
  }
  console.log(`gmail read marks: ${account.handle} asks its owner to reconnect it (workspace ${account.workspaceId})`);
};

// the CRM's mark for a conversation: read up to `at` (never back), or unread ('')
const markRead = (db, marksId, thread, at) => db.query(
  `UPDATE core."keyValuePair" SET value = jsonb_set(value, ARRAY['read', $2::text], to_jsonb(greatest(coalesce(value->'read'->>$2::text, ''), $3::text)), true), "updatedAt" = now() WHERE id = $1`,
  [marksId, thread, at]);
const markUnread = (db, marksId, thread) => db.query(
  `UPDATE core."keyValuePair" SET value = jsonb_set(value, ARRAY['read', $2::text], '""'::jsonb, true), "updatedAt" = now() WHERE id = $1`, [marksId, thread]);
// gone from the Inbox up to its latest email's time, or back
const markGone = (db, marksId, thread, at) => db.query(
  `UPDATE core."keyValuePair" SET value = jsonb_set(value, '{gone}', coalesce(value->'gone', '{}'::jsonb) || jsonb_build_object($2::text, $3::text)), "updatedAt" = now() WHERE id = $1`,
  [marksId, thread, at]);
const markBack = (db, marksId, thread) => db.query(
  `UPDATE core."keyValuePair" SET value = value #- ARRAY['gone', $2::text], "updatedAt" = now() WHERE id = $1`, [marksId, thread]);

// a list of Gmail's ids, whole (up to MOST_UNREAD)
const idsOf = async (account, query) => {
  const ids = new Set();
  let pageToken = '';
  do {
    const page = await gmail(account, `/messages?${query}&maxResults=500${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    for (const message of page?.messages ?? []) ids.add(message.id);
    pageToken = page?.nextPageToken ?? '';
  } while (pageToken && ids.size < MOST_UNREAD);
  return ids;
};

const sync = async (db, account) => {
  if (process.env.GMAIL_READ_SYNC !== 'true' || !/^[a-z0-9_]+$/.test(account.schema ?? '')) return;
  const schema = `"${account.schema}"`;
  // whose marks: the team's for a mailbox shared with the workspace, else its owner's
  let key = 'inbox-read';
  if (account.scope !== 'WORKSPACE') {
    const { rows } = await db.query(`SELECT id FROM ${schema}."workspaceMember" WHERE "userId" = $1 AND "deletedAt" IS NULL LIMIT 1`, [account.userId]);
    if (!rows[0]) return;
    key = `inbox-read-own:${rows[0].id}`;
  }
  const marksRow = (await db.query(`SELECT id, value, "applicationId" FROM core."keyValuePair" WHERE "workspaceId" = $1 AND key = $2 AND "userId" IS NULL AND "applicationId" IS NOT NULL LIMIT 1`,
    [account.workspaceId, key])).rows[0];
  const since = marksRow?.value?.since;
  if (!marksRow || typeof since !== 'string') return;
  const state = await stateOf(db, account, marksRow.applicationId);
  if (!(account.scopes ?? []).includes(MODIFY)) {
    mirrors.delete(account.id);
    if (!state.value.asked && account.userId) {
      await askToReconnect(db, account);
      state.value.asked = new Date().toISOString();
      await saveState(db, state);
    }
    return;
  }
  const channels = (await db.query(`SELECT id FROM core."messageChannel" WHERE "connectedAccountId" = $1 AND type = 'EMAIL'`, [account.id])).rows.map((row) => row.id);
  if (channels.length === 0) return;
  // the team's other ways in at its address (a shared inbox at it), for a mailbox shared with the
  // workspace: the email they bring is this mailbox's too (an app's channel, texts, isn't)
  const others = account.scope !== 'WORKSPACE' ? [] : (await db.query(`SELECT c.id FROM core."messageChannel" c JOIN core."connectedAccount" a ON a.id = c."connectedAccountId"
      WHERE a."workspaceId" = $1 AND a.id <> $2 AND a.scope = 'WORKSPACE' AND a."archivedAt" IS NULL AND lower(a.handle) = lower($3)
        AND c.type IN ('EMAIL', 'EMAIL_GROUP')`,
    [account.workspaceId, account.id, account.handle])).rows.map((row) => row.id);
  const pushed = state.value.pushed ?? {};

  // 1. Gmail's changes since last time: to the CRM (not our own), and to what we know of its unread
  // and its trash and spam; another server moved Gmail's history on meanwhile: what we know, anew
  let mirror = mirrors.get(account.id);
  if (mirror && mirror.historyId !== state.value.historyId) mirror = undefined;
  const changes = new Map();
  const deleted = new Set();
  let historyId = state.value.historyId;
  if (historyId) {
    let pageToken = '';
    do {
      const page = await gmail(account, `/history?startHistoryId=${encodeURIComponent(historyId)}&historyTypes=messageAdded&historyTypes=messageDeleted&historyTypes=labelAdded&historyTypes=labelRemoved&maxResults=500${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`)
        .catch((error) => { if (error.status === 404) return null; throw error; });
      if (!page) {
        // too far back for Gmail: from now on, and what we know of it anew
        historyId = undefined;
        mirror = undefined;
        changes.clear();
        break;
      }
      for (const record of page.history ?? []) {
        for (const added of record.messagesAdded ?? []) {
          if (!mirror) continue;
          const labels = added.message.labelIds ?? [];
          mirror.added.set(added.message.id, Date.now());
          if (labels.includes('UNREAD')) mirror.unread.add(added.message.id);
          if (isGone(labels)) mirror.gone.add(added.message.id);
        }
        for (const removed of record.messagesDeleted ?? []) {
          deleted.add(removed.message.id);
          mirror?.unread.delete(removed.message.id);
          mirror?.gone.add(removed.message.id);
        }
        for (const change of record.labelsAdded ?? []) {
          const labels = change.labelIds ?? [];
          if (isGone(labels)) mirror?.gone.add(change.message.id);
          if (!labels.includes('UNREAD')) continue;
          mirror?.unread.add(change.message.id);
          changes.set(change.message.id, 'unread');
        }
        for (const change of record.labelsRemoved ?? []) {
          const labels = change.labelIds ?? [];
          if (isGone(labels) && !isGone(change.message.labelIds ?? [])) mirror?.gone.delete(change.message.id);
          if (!labels.includes('UNREAD')) continue;
          mirror?.unread.delete(change.message.id);
          changes.set(change.message.id, 'read');
        }
      }
      historyId = page.historyId ?? historyId;
      pageToken = page.nextPageToken ?? '';
    } while (pageToken);
  }
  // ours, seen coming back: not a change of Gmail's
  for (const [id, change] of Object.entries(pushed)) if (changes.get(id) === change) changes.delete(id);
  state.value.pushed = {};
  if (!historyId) historyId = (await gmail(account, '/profile')).historyId;
  if (!mirror) {
    // Gmail's unread emails, all of them, and those in its trash and spam (their history goes on
    // from historyId)
    const unread = await idsOf(account, 'labelIds=UNREAD');
    const gone = new Set([...await idsOf(account, 'labelIds=TRASH&includeSpamTrash=true'), ...await idsOf(account, 'labelIds=SPAM&includeSpamTrash=true')]);
    mirror = { unread, gone, from: new Date().toISOString(), added: new Map() };
    mirrors.set(account.id, mirror);
    // the first time ever: what Gmail had unread, to go back to
    if (!state.value.startedAt) {
      state.value.startedAt = mirror.from;
      state.value.unreadAtStart = [...unread].slice(0, 5000);
      console.log(`gmail read marks: ${account.handle} kept in step from now on (${unread.size} unread in Gmail, workspace ${account.workspaceId})`);
    }
  }
  for (const [id, at] of mirror.added) if (Date.now() - at > KNOWN_MS) mirror.added.delete(id);
  state.value.historyId = historyId;
  mirror.historyId = historyId;

  // the team's addresses: theirs are anyone else's
  const team = (await db.query(`SELECT lower(handle) AS address FROM core."connectedAccount" WHERE "workspaceId" = $1
      UNION SELECT lower(unnest("handleAliases")) FROM core."connectedAccount" WHERE "workspaceId" = $1
      UNION SELECT lower("userEmail") FROM ${schema}."workspaceMember" WHERE "deletedAt" IS NULL`, [account.workspaceId])).rows.map((row) => row.address).filter(Boolean);
  const OURS = `(EXISTS (SELECT 1 FROM ${schema}."messageChannelMessageAssociation" o WHERE o."messageId" = m.id AND o.direction = 'OUTGOING' AND o."deletedAt" IS NULL)
    OR EXISTS (SELECT 1 FROM ${schema}."messageParticipant" p WHERE p."messageId" = m.id AND p.role = 'FROM' AND p."deletedAt" IS NULL
      AND (p."workspaceMemberId" IS NOT NULL OR lower(p.handle) = ANY($3::text[]))))`;

  // the emails at this address since the Inbox began (for what's gone, the last GONE_DAYS too), by
  // their ids in Gmail: the mailbox's own
  const from = [since, new Date(Date.now() - GONE_DAYS * DAY_MS).toISOString()].sort()[0];
  const { rows } = await db.query(`SELECT a."messageExternalId" AS id, m."messageThreadId" AS thread, m."receivedAt" AS at, a."createdAt" AS imported, ${OURS} AS ours
      FROM ${schema}."messageChannelMessageAssociation" a JOIN ${schema}.message m ON m.id = a."messageId"
      WHERE a."messageChannelId" = ANY($1::uuid[]) AND a."deletedAt" IS NULL AND m."deletedAt" IS NULL AND m."messageThreadId" IS NOT NULL
        AND a."messageExternalId" IS NOT NULL AND m."receivedAt" > $2`, [channels, from, team]);
  // and theirs that came only another way, once found in Gmail by their Message-ID (DELETED: found,
  // then deleted for good there); those not found yet looked for again after a while
  const found = state.value.found ?? {};
  const missing = state.value.missing ?? {};
  state.value.found = found;
  state.value.missing = missing;
  if (others.length) {
    const theirs = (await db.query(`SELECT DISTINCT ON (m.id) m.id AS message, m."headerMessageId" AS header, m."messageThreadId" AS thread, m."receivedAt" AS at, a."createdAt" AS imported, ${OURS} AS ours
        FROM ${schema}."messageChannelMessageAssociation" a JOIN ${schema}.message m ON m.id = a."messageId"
        WHERE a."messageChannelId" = ANY($1::uuid[]) AND a.direction = 'INCOMING' AND a."deletedAt" IS NULL AND m."deletedAt" IS NULL
          AND m."messageThreadId" IS NOT NULL AND m."headerMessageId" IS NOT NULL AND m."receivedAt" > $2
          AND NOT EXISTS (SELECT 1 FROM ${schema}."messageChannelMessageAssociation" g WHERE g."messageId" = m.id AND g."messageChannelId" = ANY($4::uuid[]) AND g."deletedAt" IS NULL)
        ORDER BY m.id`, [others, from, team, channels])).rows.filter((row) => !row.ours);
    const current = new Set(theirs.map((row) => row.message));
    for (const message of Object.keys(found)) if (!current.has(message)) delete found[message];
    for (const message of Object.keys(missing)) if (!current.has(message)) delete missing[message];
    const byGmail = new Map(Object.entries(found).map(([message, id]) => [id, message]));
    for (const id of deleted) if (byGmail.has(id)) found[byGmail.get(id)] = DELETED;
    // the latest first
    let asked = 0;
    for (const row of theirs.sort((a, b) => iso(b.at).localeCompare(iso(a.at)))) {
      if (found[row.message] !== undefined) continue;
      const tried = missing[row.message];
      const age = Date.now() - new Date(row.at).getTime();
      if (tried && Date.now() - Date.parse(tried) < (age < DAY_MS ? RETRY_MS : DAY_MS)) continue;
      if (asked >= LOOKUPS) break;
      asked += 1;
      try {
        const header = String(row.header).trim().replace(/^<|>$/g, '');
        const id = (await gmail(account, `/messages?q=${encodeURIComponent(`rfc822msgid:${header}`)}&includeSpamTrash=true&maxResults=1`))?.messages?.[0]?.id;
        if (!id) {
          missing[row.message] = new Date().toISOString();
          continue;
        }
        const labels = (await gmail(account, `/messages/${encodeURIComponent(id)}?format=minimal`))?.labelIds ?? [];
        found[row.message] = id;
        delete missing[row.message];
        mirror.added.set(id, Date.now());
        if (labels.includes('UNREAD')) mirror.unread.add(id);
        else mirror.unread.delete(id);
        if (isGone(labels)) mirror.gone.add(id);
        else mirror.gone.delete(id);
      } catch (error) {
        if (error.status === 404) {
          missing[row.message] = new Date().toISOString();
          continue;
        }
        // Gmail's quota, most likely: the rest next time
        say(`${account.id}:find`, error instanceof Error ? error.message : String(error));
        break;
      }
    }
    if (asked && asked < LOOKUPS) tell(`${account.id}:find`);
    for (const row of theirs) {
      const id = found[row.message];
      if (id) rows.push({ id: id === DELETED ? null : id, deleted: id === DELETED, thread: row.thread, at: row.at, imported: row.imported, ours: false });
    }
  }

  // Gmail's changes, to the CRM: unread there is unread here; read there, read here up to it
  if (changes.size) {
    const changed = rows.filter((row) => row.id && changes.has(row.id) && iso(row.at) > since);
    const unread = new Set(changed.filter((row) => changes.get(row.id) === 'unread').map((row) => row.thread));
    const read = new Map();
    for (const row of changed) if (changes.get(row.id) === 'read' && !unread.has(row.thread)) read.set(row.thread, latest(read.get(row.thread), iso(row.at)));
    for (const thread of unread) await markUnread(db, marksRow.id, thread);
    for (const [thread, at] of read) await markRead(db, marksRow.id, thread, at);
    if (unread.size || read.size) console.log(`gmail read marks: ${account.handle}: ${read.size} read in Gmail, ${unread.size} marked unread there`);
  }

  // 2. the two agree, over the conversations' emails at this address since the Inbox began
  if (rows.length === 0) return saveState(db, state);
  const byThread = new Map();
  for (const row of rows) byThread.set(row.thread, [...(byThread.get(row.thread) ?? []), row]);
  const threads = [...byThread.keys()];
  // gone: all its emails in Gmail's trash or spam, or deleted for good
  const gone = new Set(threads.filter((thread) => byThread.get(thread).every((row) => row.deleted || mirror.gone.has(row.id))));
  // our latest in each, whichever way it went: answered, it's read
  const answered = new Map((await db.query(`SELECT m."messageThreadId" AS thread, max(m."receivedAt") AS at FROM ${schema}.message m
      WHERE m."messageThreadId" = ANY($1::uuid[]) AND m."deletedAt" IS NULL AND ${OURS.replace('$3', '$2')} GROUP BY 1`, [threads, team])).rows.map((row) => [row.thread, iso(row.at)]));
  const value = (await db.query(`SELECT value FROM core."keyValuePair" WHERE id = $1`, [marksRow.id])).rows[0]?.value ?? {};
  const marks = value.read ?? {};
  // known to Gmail as read: brought in before the full list, or seen in its history since
  const known = (row) => iso(row.imported) < mirror.from || mirror.added.has(row.id);
  const toRead = [];
  const toUnread = [];
  const readHere = new Map();
  for (const thread of threads) {
    if (gone.has(thread)) continue;
    const emails = byThread.get(thread).filter((row) => row.id && iso(row.at) > since).sort((a, b) => iso(a.at).localeCompare(iso(b.at)));
    if (emails.length === 0) continue;
    const mark = marks[thread];
    if (mark === '') {
      if (!emails.some((row) => mirror.unread.has(row.id))) toUnread.push(emails[emails.length - 1].id);
      continue;
    }
    const upTo = latest(mark, since, answered.get(thread));
    const theirs = emails.filter((row) => !row.ours);
    for (const row of theirs) if (iso(row.at) <= upTo && mirror.unread.has(row.id)) toRead.push(row.id);
    const newer = theirs.filter((row) => iso(row.at) > upTo);
    if (newer.length && newer.every((row) => known(row) && !mirror.unread.has(row.id))) readHere.set(thread, iso(newer[newer.length - 1].at));
  }
  if (toRead.length) await modify(account, toRead, { removeLabelIds: ['UNREAD'] });
  if (toUnread.length) await modify(account, toUnread, { addLabelIds: ['UNREAD'] });
  for (const id of toRead) {
    mirror.unread.delete(id);
    state.value.pushed[id] = 'read';
  }
  for (const id of toUnread) {
    mirror.unread.add(id);
    state.value.pushed[id] = 'unread';
  }
  for (const [thread, at] of readHere) await markRead(db, marksRow.id, thread, at);

  // 3. gone from the Inbox up to its latest email (ours from the CRM too: a new one brings it back),
  // or back when one of its emails left Gmail's trash or spam
  const goneMarks = value.gone ?? {};
  const lastOf = gone.size === 0 ? new Map() : new Map((await db.query(`SELECT "messageThreadId" AS thread, max("receivedAt") AS at FROM ${schema}.message
      WHERE "messageThreadId" = ANY($1::uuid[]) AND "deletedAt" IS NULL GROUP BY 1`, [[...gone]])).rows.map((row) => [row.thread, iso(row.at)]));
  let away = 0;
  let back = 0;
  for (const thread of gone) {
    const at = lastOf.get(thread);
    if (!at || goneMarks[thread] === at) continue;
    await markGone(db, marksRow.id, thread, at);
    if (goneMarks[thread] === undefined) away += 1;
  }
  for (const thread of threads) {
    if (gone.has(thread) || goneMarks[thread] === undefined) continue;
    await markBack(db, marksRow.id, thread);
    back += 1;
  }
  if (toRead.length || toUnread.length || readHere.size || away || back) {
    console.log(`gmail read marks: ${account.handle}: ${toRead.length} read in Gmail, ${toUnread.length} unread in Gmail, ${readHere.size} read here (read in Gmail first), ${away} gone (Gmail's trash, spam), ${back} back`);
  }
  await saveState(db, state);
};

// One server keeps them (an instance may run several): the one holding a lock in the database, on
// a connection of its own, for as long as it runs; another takes over when it goes
const LOCK = 'olcrm-gmail-read-marks';
let leader = null;
const lead = async (Client) => {
  if (leader) {
    const alive = await leader.query('SELECT 1').then(() => true, () => false);
    if (alive) return true;
    leader.end().catch(() => {});
    leader = null;
    mirrors.clear();
  }
  const client = new Client({ connectionString: process.env.PG_DATABASE_URL });
  try {
    await client.connect();
    const { rows } = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [LOCK]);
    if (!rows[0]?.ok) {
      await client.end().catch(() => {});
      return false;
    }
    client.on('error', () => {});
    leader = client;
    mirrors.clear();
    return true;
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
};

let busy = false;
const tick = async (Client) => {
  if (busy) return;
  busy = true;
  const db = new Client({ connectionString: process.env.PG_DATABASE_URL });
  try {
    if (!(await lead(Client))) return;
    await db.connect();
    const { rows } = await db.query(`SELECT a.id, a."workspaceId", a.handle, a.scope, a.scopes, a."accessToken", a."refreshToken", a."accessTokenExpiresAt",
        uw."userId", w."databaseSchema" AS schema
      FROM core."connectedAccount" a JOIN core.workspace w ON w.id = a."workspaceId" LEFT JOIN core."userWorkspace" uw ON uw.id = a."userWorkspaceId"
      WHERE a.provider = 'google' AND a."archivedAt" IS NULL AND a."authFailedAt" IS NULL`);
    for (const account of rows) {
      try {
        await sync(db, account);
        tell(account.id, `${account.handle}: in step again`);
      } catch (error) {
        say(account.id, error instanceof Error ? error.message : String(error));
      }
    }
    tell('db');
  } catch (error) {
    say('db', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
    await db.end().catch(() => {});
  }
};

try {
  if (process.env.GMAIL_READ_SYNC !== 'true') return;
  if (!process.env.PG_DATABASE_URL) throw new Error('no PG_DATABASE_URL');
  const { Client } = require(require.resolve('pg', { paths: [SERVER] }));
  if (require.main === module) {
    tick(Client).then(() => process.exit(0));
  } else {
    // the database may come up after the server: the first try a little later
    setTimeout(() => tick(Client), 20_000).unref();
    setInterval(() => tick(Client), EVERY).unref();
  }
} catch (error) {
  say('start', `off: ${error instanceof Error ? error.message : error}`);
}
