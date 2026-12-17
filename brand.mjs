// Our branding (brand.json) on a built Twenty (the image's /app/packages), run once in the image
// build: nothing goes to Twenty's own services, and users see a name where Twenty named itself (the
// web app and its translations, emails, the AI chat). That name is the client's: the files keep a
// placeholder in a copy (the templates directory) that runtime.cjs fills from BRAND_NAME when Twenty
// starts, and ours until then. Links, the logo and the email footer stay ours. Every rule expects
// its matches, so when an upgrade moves or rewords something the build fails naming the rule
// instead of shipping half of it. Settings pages only workspace admins see (that's us) are left
// as they are.
// Usage: node brand.mjs [packages directory] [templates directory]
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';

const brand = JSON.parse(readFileSync(new URL('./brand.json', import.meta.url), 'utf8'));
const root = process.argv[2] ?? '/app/packages';
const templates = process.argv[3] ?? '/app/brand/templates';
// where the client's name goes; runtime.cjs writes it in, brand.name until then
const NAME = '__BRAND_NAME__';
// where the client's logo goes (BRAND_LOGO, an https address), nothing until then: ours stands in
const LOGO = '__BRAND_LOGO__';
// the tab's icon from the first paint: the client's logo, or ours
const ICON = '__BRAND_ICON__';
const server = `${root}/twenty-server/dist`;
const front = `${server}/front`;
const emails = `${root}/twenty-emails/dist`;
const shared = `${root}/twenty-shared/dist`;

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
const code = (path) => /\.(m?js|html|json)$/.test(path) && !path.endsWith('.d.ts');
const files = [...walk(server), ...walk(emails), ...walk(shared)].filter(code);

const contents = new Map();
const read = (path) => contents.get(path) ?? readFileSync(path, 'utf8');
const failures = [];
const report = [];

// replaces `from` (a string, or a global regex) in `paths`; `expected` is the total number of
// matches, or 'some' for at least one
const rule = (name, paths, from, to, expected) => {
  const pattern = typeof from === 'string' ? new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : from;
  let count = 0;
  for (const path of paths) {
    const before = read(path);
    const after = before.replace(pattern, (...match) => {
      count += 1;
      return typeof to === 'function' ? to(...match) : to;
    });
    if (after !== before) contents.set(path, after);
  }
  const ok = expected === 'some' ? count > 0 : count === expected;
  report.push(`${ok ? '✓' : '✗'} ${name}: ${count}${ok ? '' : ` (expected ${expected})`}`);
  if (!ok) failures.push(name);
};

const inDir = (dir, test = () => true) => files.filter((path) => path.startsWith(`${dir}/`) && test(path));
const named = (dir, pattern) => inDir(dir, (path) => pattern.test(relative(dir, path)));
const word = /\bTwenty\b/g;
// an image of ours, from the instance itself: the web app's origin, or SERVER_URL in emails
const icon = '/images/icons/android/android-launchericon-192-192.png';
const ourIcon = `(window.location.origin+"${icon}")`;
// the workspace's logo until it's loaded (the tab's icon, the sign-in page, the sidebar), and for a
// workspace without one: the client's, or ours
const webIcon = `("${LOGO}"||${ourIcon})`;
const mailIcon = (path) => `((process.env.SERVER_URL||"").replace(/\\/$/,"")+"${path}")`;

// the page itself: title, link previews, the installed app
rule('page title', [`${front}/index.html`], '<title>Twenty</title>', `<title>${NAME}</title>`, 1);
rule('page previews', [`${front}/index.html`], 'content="Twenty"', `content="${NAME}"`, 2);
rule('page description', [`${front}/index.html`], 'A modern open-source CRM', brand.description, 3);
// the tab's icon from the first paint: the page's own (the web app takes it over once loaded,
// data-rh) is the client's, not ours, which the tab would show until then
rule('page icon', [`${front}/index.html`], /(<link\s+rel="icon"\s+type="image\/x-icon"\s+)href="\/images\/icons\/android\/android-launchericon-48-48\.png"/g,
  (_, link) => `${link}href="${ICON}"`, 1);
rule('preview images (Twenty\'s)', [`${front}/index.html`], /\n\s*<meta\s+(?:property="og:image"|name="twitter:image")\s+content="[^"]*"\s*\/>/g, '', 2);
// marks on the menu's links to our pages (menu-badges.js, as it is): the Inbox's unread
// conversations, a dot on Today; drawn from a route of the next-actions module
const menuBadges = readFileSync(new URL('./menu-badges.js', import.meta.url), 'utf8');
rule('menu badges', [`${front}/index.html`], '</body>', () => `<script>\n${menuBadges}</script>\n  </body>`, 1);
rule('app manifest', [`${front}/manifest.json`], /"(short_name|name)": "Twenty"/g, (_, key) => `"${key}": "${NAME}"`, 2);

// the web app's translations (every language writes the name in Latin letters)
const catalogs = inDir(front, (path) => /^var \w+=JSON\.parse\(`\{"/.test(read(path).slice(0, 40)));
rule('web app translations', catalogs, word, NAME, 'some');

// the web app's own strings and links
const assets = inDir(`${front}/assets`);
rule('page title fallback', assets, 'default:return"Twenty"}', `default:return"${NAME}"}`, 1);
rule('timeline: changes without a person', assets, '.lastName}`:"Twenty"', `.lastName}\`:"${NAME}"`, 1);
// (minified names change between versions, and `$` is one: [\w$]+)
rule('sign-in legal links', assets, /([\w$]+)="https:\/\/twenty\.com"(?=,[\w$]+=\([\w$]+,[\w$]+\)=>\{const [\w$]+=new Intl\.Locale)/g,
  (_, base) => `${base}="${brand.legal}"`, 1);
rule('sign-in legal links, without a language', assets,
  /return new URL\([\w$]+\?`\/\$\{[\w$]+\}\/\$\{([\w$]+)\}`:`\/\$\{\1\}`,([\w$]+)\)\.toString\(\)/g,
  (_, path, base) => `return new URL(\`/\${${path}}\`,${base}).toString()`, 1);
// the tab's icon is the client's logo when it has one: the workspace's comes later, at another
// address, and the tab would change again for the same picture
// (2.65: the icon's address is worked out once, for the plain icon and the one with a dot)
rule('tab icon: the client\'s logo', assets,
  /([\w$]+)=(\(0,[\w$]+\.isNonEmptyString\)\([\w$]+\?\.logo\)\?[\w$]+\(\{imageUrl:[\w$]+\.logo,baseUrl:[\w$]+\}\)\?\?"https:\/\/twentyhq\.github\.io\/placeholder-images\/workspaces\/twenty-logo\.png":[\w$]+),/g,
  (_, name, workspace) => `${name}="${LOGO}"||(${workspace}),`, 1);
rule('workspace logo placeholder', assets, '"https://twentyhq.github.io/placeholder-images/workspaces/twenty-logo.png"', webIcon, 12);
rule('people placeholders (email sync)', assets, /`https:\/\/twentyhq\.github\.io\/placeholder-images\/people\/image-\$\{\w+\}\.png`/g, ourIcon, 1);
// where records open is the client's (olcrm sets it on every object), not each person's: the
// choice leaves the workspace menu
rule('open records in (the workspace menu)', assets,
  /\w+&&\(0,\w+\.jsx\)\(\w+\.ActionItem,\{startIcon:\(0,\w+\.jsx\)\(\w+,\{Icon:\w+\[\w+\]\.Icon\}\),description:\w+\._\(\w+\[\w+\]\.label\),page:"open-record-in",children:\w+\._\(\{id:"C39K59"\}\)\}\),/g, '', 1);
// the workspace menu goes (theme and log out are in Settings, for everyone; the rest was ours or
// Twenty's): the workspace's logo and name stay in the sidebar, without the menu or its chevron
rule('workspace menu (gone)', assets,
  // (2.67: the trigger sits in a tooltip and is disabled while the sidebar is edited)
  /(([\w$]+)=\(\{shouldHideLabel:([\w$]+)=!1\}\)=>\{const[^;]*?;)(return\(0,([\w$]+)\.jsxs\)\([\w$]+,\{dropdownId:[\w$]+,type:"menu",children:\[\(0,\5\.jsx\)\([\w$]+,\{content:[\w$]+\._\(\{id:"[^"]+"\}\),disabled:![\w$]+,delay:[\w$]+\.noDelay,side:"bottom",disableHoverablePopup:!0,children:\(0,\5\.jsx\)\([\w$]+\.Trigger,\{nativeButton:!1,disabled:([\w$]+),render:\(0,\5\.jsx\)\(([\w$]+),\{shouldHideLabel:\3\}\),children:\(0,\5\.jsx\)\(([\w$]+),\{disabled:\6,shouldHideLabel:\3\}\)\}\)\}\),)/g,
  (_, head, _name, label, rest, jsx, disabled, frame, face) => `${head}return(0,${jsx}.jsx)(${frame},{shouldHideLabel:${label},children:(0,${jsx}.jsx)(${face},{disabled:${disabled},shouldHideLabel:${label}})});${rest}`, 1);
rule('workspace menu: its chevron (gone)', assets,
  /(\(0,([\w$]+)\.jsx\)\([\w$]+,\{children:[\w$]+\?\.displayName\?\?""\}\)\}\)\}\)),\(0,\2\.jsx\)\([\w$]+,\{children:\(0,\2\.jsx\)\([\w$]+,\{size:([\w$]+)\.icon\.size\.md,stroke:\3\.icon\.stroke\.sm\}\)\}\)/g,
  (_, kept) => kept, 1);
// without the menu the workspace's name is no button: no hand, no hover. And its logo is the client's
// (BRAND_LOGO, an address the browser keeps) when there is one: the workspace's comes at a new
// address every session, and its initial showed until it loaded
const drawer = named(`${front}/assets`, /^NavigationDrawerFixedContent-/);
rule('workspace name: no hand', drawer, /([\w$]+)=\(\)=>\(\{disabled:([\w$]+)\}\)=>\2\?"default":"pointer"/g, (_, style) => `${style}=()=>()=>"default"`, 1);
rule('workspace name: no hover background', drawer,
  /([\w$]+)=\(\)=>\(\{disabled:([\w$]+)\}\)=>\2\?"transparent":[\w$]+\.background\.transparent\.lighter/g, (_, style) => `${style}=()=>()=>"transparent"`, 1);
rule('workspace name: no hover border', drawer,
  /([\w$]+)=\(\)=>\(\{disabled:([\w$]+)\}\)=>\2\?"transparent":[\w$]+\.border\.color\.medium/g, (_, style) => `${style}=()=>()=>"transparent"`, 1);
rule('sidebar logo: the client\'s', drawer,
  /(imageProps:\{alt:[\w$]+\?"":([\w$]+)\?\.displayName\?\?""\},name:\2\?\.displayName\|\|"",colorSeed:[\w$]+\(\2\?\.displayName\),src:)([\w$]+\(\2\?\.logo\?\?)/g,
  (_, head, _workspace, workspaceLogo) => `${head}"${LOGO}"||${workspaceLogo}`, 1);
// members are ours (the owner account invites them): Invite user leaves the workspace menu, where
// it led everyone to a Settings page only admins may use
rule('invite user (the workspace menu)', assets,
  /\(0,[\w$]+\.jsx\)\([\w$]+\.ActionItem,\{render:\(0,[\w$]+\.jsx\)\([\w$]+,\{to:`\$\{[\w$]+\([\w$]+\.WorkspaceMembersPage\)\}#invite`\}\),startIcon:\(0,[\w$]+\.jsx\)\([\w$]+,\{\}\),children:[\w$]+\._\(\{id:"x1m5RZ"\}\)\}\),/g, '', 1);
// A front component's code comes with the application token its page took when it opened; a page
// left open past that token's life (30 minutes) that loads new code (a release changes it) gets a
// 401 and shows an error until reloaded. It reloads once instead (not twice within a minute), with
// a fresh token
rule('front component code: a stale token reloads the page', assets,
  /catch\(([\w$]+)\)\{([\w$]+)\|\|([\w$]+)\(\1 instanceof Error\?\1:Error\(String\(\1\)\)\)\}\}\)\(\),([\w$]+)\.current=!0/g,
  (_, error, gone, fail, mounted) =>
    `catch(${error}){if(!${gone}&&/^Failed to fetch .*: 401( |$)/.test(String(${error}?.message))&&(()=>{try{const k="olcrm:front-component-reload",t=Number(sessionStorage.getItem(k)||0);if(Date.now()-t<6e4)return!1;sessionStorage.setItem(k,String(Date.now()));location.reload();return!0}catch{return!1}})())return;${gone}||${fail}(${error} instanceof Error?${error}:Error(String(${error})))}})(),${mounted}.current=!0`,
  1);
// a related record's card unfolds into every field of it, whatever the record's page shows: it stays
// the record's name, which opens its page
rule('related record cards (no unfolding)', assets,
  /\(0,[\w$]+\.jsx\)\([\w$]+,\{onClick:[\w$]+,"data-testid":"expand-button",children:\(0,[\w$]+\.jsx\)\([\w$]+,\{className:"displayOnHover",children:\(0,[\w$]+\.jsx\)\([\w$]+,\{emphasis:"subtle","aria-label":[\w$]+\._\(\{id:"bH7fqD"\}\),children:\(0,[\w$]+\.jsx\)\([\w$]+,\{\}\)\}\)\}\)\}\),/g, '', 1);
// Settings' Documentation entry (under Other, beside Logout, for everyone) opens Twenty's user guide,
// written for workspace admins: clients aren't, and we have no guide of theirs yet
rule('settings menu: documentation (hidden)', assets,
  /\{(label:[\w$]+\._\(\{id:"TvY\/XA"\}\),onClick:\(\)=>[\w$]+\([\w$]+\(\{locale:[\w$]+\?\.locale\}\)\),Icon:[\w$]+)\}/g, (_, item) => `{${item},isHidden:!0}`, 1);
// Appearance offers a parody theme, "Salesfarce", with an Enterprise badge: not for clients
rule('appearance: the Salesfarce theme (hidden)', assets, /,\{value:[\w$]+,label:[\w$]+\._\(\{id:"T3H3GG"\}\)\}/g, '', 1);
// Replying to an email: Twenty scrolls a long reply and keeps it while unsent since 2.60 (the
// rules we had for it went with the upgrade to 2.65, core first)
rule('help links', [...assets, ...inDir(shared)], /"https:\/\/docs\.twenty\.com(?:\/[^"]*)?"/g, `"${brand.help}"`, 4);
// company logos from the instance itself (the enrichment module's icons route), not Twenty's service.
// The web app takes an address without a host for one of its files (/files/…), so it gets the page's
// origin; the server's copies, which never draw a logo, keep the path
rule('company logos', assets, '`https://twenty-icons.com/${', `\`\${window.location.origin}${brand.icons}/\${`, 1);
rule('company logos (the server\'s copies)', inDir(shared), 'https://twenty-icons.com', brand.icons, 4);

// emails: logo, footer and text
const emailCode = named(emails, /^index\.m?js$/);
rule('email logo', emailCode, '"https://app.twenty.com/images/icons/windows11/Square150x150Logo.scale-100.png"', mailIcon('/images/icons/windows11/Square150x150Logo.scale-100.png'), 2);
rule('email workspace placeholder', emailCode, '"https://twentyhq.github.io/placeholder-images/workspaces/twenty-logo.png"', mailIcon(icon), 2);
rule('email footer: website', emailCode, 'href: "https://twenty.com/"', `href: "${brand.website}"`, 2);
rule('email footer: source', emailCode, 'href: "https://github.com/twentyhq/twenty"', `href: "${brand.source || brand.website}"`, 2);
rule('email footer: guides', emailCode, /href: "https:\/\/docs\.twenty\.com\/[^"]*"/g, `href: "${brand.help}"`, 4);
rule('email footer: operator', emailCode, 'i18n._("Twenty.com, Public Benefit Corporation")', JSON.stringify(brand.operator), 2);
rule('email footer: place', emailCode, 'i18n._("San Francisco / Paris")', JSON.stringify(brand.website.replace(/^https:\/\//, '')), 2);
rule('email text', emailCode, word, NAME, 26);
rule('email translations', named(emails, /^locales\/generated\/[^/]+\.m?js$/), word, NAME, 'some');

// the server: its messages (email subjects among them), the AI chat and agents
const serverCode = inDir(server, (path) => !path.startsWith(`${front}/`));
rule('server translations', named(server, /^engine\/core-modules\/i18n\/locales\/generated\/[^/]+\.js$/), word, NAME, 'some');
rule('server messages', serverCode, /message: "[^"\n]*\bTwenty\b[^"\n]*"/g, (match) => match.replace(word, NAME), 11);
const prompts = named(server, /^engine\/metadata-modules\/ai\/(ai-chat\/constants\/(chat-system-prompts\.const|workspace-setup(-alternative)?-system-prompt\.constant)|ai-agent(-execution)?\/constants\/agent-run-base-system-prompt\.const|ai-agent-trigger\/constants\/agent-trigger-base-system-prompt\.const)\.js$/);
rule('AI prompts', prompts, word, NAME, 22);
// the chat's help search sends the question to Twenty's documentation server: not offered, not
// callable by name, not preloaded (the chat and MCP clients)
const actionTools = named(server, /^engine\/core-modules\/tool-provider\/providers\/action-tool\.provider\.js$/);
rule('AI help search (off)', actionTools, /\n\s*descriptors\.push\(this\.buildDescriptor\('search_help_center', [^\n]*\);/g, '', 1);
rule('AI help search, by name (off)', actionTools, /\n\s*\[\n\s*'search_help_center',\n\s*this\.searchHelpCenterTool\n\s*\],/g, '', 1);
rule('AI help search, preloaded (off)', named(server, /^engine\/core-modules\/tool-provider\/constants\/common-preload-tools\.const\.js$/),
  /(const COMMON_PRELOAD_TOOLS = \[)\n\s*'search_help_center',?/g, (_, head) => head, 1);

// two-factor sign-in: the authenticator app names the account "<workspace> CRM" (one owner signs in
// to every client's, so its entries tell them apart, and say what they are), the client's name
// without one (Twenty's was "Twenty - <workspace>")
rule('2FA issuer', named(server, /^engine\/core-modules\/two-factor-authentication\/two-factor-authentication\.service\.js$/),
  /`Twenty\$\{workspaceDisplayName \? ` - \$\{workspaceDisplayName\}` : ''\}`/g,
  `(workspaceDisplayName ? workspaceDisplayName.replace(/\\s*CRM$/i, "") + " CRM" : "${NAME}")`, 2);
// the MCP server: its name, its instructions to the client's model, its card for directories
rule('MCP server name', named(server, /^engine\/api\/mcp\/constants\/mcp-server-info\.const(ant)?\.js$/), "name: 'Twenty MCP Server'", `name: '${NAME} MCP Server'`, 1);
// (2.67: "Twenty primitives", the platform's own ideas, are in them too)
rule('MCP instructions', named(server, /^engine\/api\/mcp\/utils\/build-mcp-server-instructions\.util\.js$/), word, NAME, 2);
const mcpCard = named(server, /^engine\/core-modules\/well-known\/utils\/build-mcp-server-card\.util\.js$/);
rule('MCP card: website', mcpCard, "'https://twenty.com'", `'${brand.website}'`, 1);
rule('MCP card: name', mcpCard, /\bTwenty CRM\b/g, NAME, 2);
// a registry name is reverse DNS: our website's host, then the product
const host = new URL(brand.website).hostname.split('.').reverse().join('.');
const registryName = `${host}/${brand.name.toLowerCase()}`;
rule('MCP card: registry name', mcpCard, "name: 'com.twenty/twenty'", `name: '${registryName}'`, 1);
rule('MCP card: source', mcpCard, "url: 'https://github.com/twentyhq/twenty'", `url: '${brand.source || brand.website}'`, 1);

// where an object's records open, as the workspace set it: Twenty keeps that on its own objects as an
// override and answers with the value under it (it does read the override for isActive)
rule('objects open where the workspace set them', named(server, /^engine\/metadata-modules\/object-metadata\/utils\/from-object-metadata-entity-to-object-metadata-dto\.util\.js$/),
  '        openRecordIn: entity.openRecordIn,\n',
  `        openRecordIn: (()=>{
            const overrideValue = (0, _readauthoredoverridepropertyutil.readAuthoredOverrideProperty)({ metadataName: 'objectMetadata', overrides: entity.overrides, path: ['openRecordIn'], authorContext: { ownerApplicationUniversalIdentifier: undefined } });
            return typeof overrideValue === 'string' ? overrideValue : entity.openRecordIn;
        })(),\n`, 1);

// a shared inbox (a WORKSPACE-scope mailbox, an email group) sends for code with no person behind it
// (an app's cron or event, an API key), as Twenty's own workflows and agents send: its sendEmail and
// myConnectedAccounts take only a person's token (a token without one: the WORKSPACE-scope accounts
// alone, a person's own never). Proposed upstream (twentyhq/twenty#30849); the rules go once
// Twenty has it (core first).
const connectedAccounts = `${server}/engine/metadata-modules/connected-account`;
rule('shared inboxes without a person: sendEmail', named(server, /^modules\/messaging\/message-outbound-manager\/resolvers\/send-email\.resolver\.js$/),
  '_ts_param(2, (0, _authuserworkspaceiddecorator.AuthUserWorkspaceId)()),',
  '_ts_param(2, (0, _authuserworkspaceiddecorator.AuthUserWorkspaceId)({ allowUndefined: true })),', 1);
rule('shared inboxes without a person: myConnectedAccounts', named(connectedAccounts, /^resolvers\/connected-account\.resolver\.js$/),
  `    (0, _allowsuspendedworkspacedecorator.AllowSuspendedWorkspace)(),
    _ts_param(0, (0, _authworkspacedecorator.AuthWorkspace)()),
    _ts_param(1, (0, _authuserworkspaceiddecorator.AuthUserWorkspaceId)()),`,
  `    (0, _allowsuspendedworkspacedecorator.AllowSuspendedWorkspace)(),
    _ts_param(0, (0, _authworkspacedecorator.AuthWorkspace)()),
    _ts_param(1, (0, _authuserworkspaceiddecorator.AuthUserWorkspaceId)({ allowUndefined: true })),`, 1);
rule('shared inboxes without a person: the accounts listed', named(connectedAccounts, /^utils\/build-connected-account-usable-by-caller-where\.util\.js$/),
  `        {
            ...baseWhere,
            userWorkspaceId
        }
    ];`,
  `        ...userWorkspaceId == null ? [] : [{
            ...baseWhere,
            userWorkspaceId
        }]
    ];`, 1);
rule('shared inboxes without a person: the account checked', named(connectedAccounts, /^utils\/is-connected-account-usable-by-caller\.util\.js$/),
  "connectedAccount.scope === 'WORKSPACE' || connectedAccount.userWorkspaceId === userWorkspaceId;",
  "connectedAccount.scope === 'WORKSPACE' || userWorkspaceId != null && connectedAccount.userWorkspaceId === userWorkspaceId;", 1);

// a change a person makes to an app's view on a field another app added to that object failed
// "View field to update parent view object not found" up to 2.66: Twenty has it from 2.67 (the
// rule we had for it went with the upgrade, core first)

// a mailbox at a shared inbox's address is the team's (shared-mailboxes.cjs, in the server), and
// people write from it rather than through the inbox: the web app's sending mailboxes leave out an
// inbox a mailbox at its address stands for (the composer's From lists addresses, and took the
// first account at one), and a reply in a thread goes from the mailbox that has its last message
// (the inbox has it too when Google forwards the address to it) over the inbox
const mailboxes = join(dirname(templates), 'shared-mailboxes.cjs');
rule('shared mailboxes: the server shares them', [`${server}/main.js`], /^"use strict";\n/g, `"use strict";\nrequire(${JSON.stringify(mailboxes)});\n`, 1);
rule('shared mailboxes: the composer sends from the mailbox, not the inbox', assets,
  /([\w$]+)=([\w$]+)=>\2\.filter\(([\w$]+)=>!([\w$]+)\(\3\.archivedAt\)&&([\w$]+)\(\{connectedAccount:\3,operation:([\w$]+)\.SEND\}\)\)/g,
  (_, sendable, list, account, isDefined, can, operation) => `${sendable}=${list}=>{const olcrm$s=${list}.filter(${account}=>!${isDefined}(${account}.archivedAt)&&${can}({connectedAccount:${account},operation:${operation}.SEND}));return olcrm$s.filter(olcrm$a=>olcrm$a.provider!=="email_group"||!olcrm$s.some(olcrm$b=>olcrm$b.provider!=="email_group"&&String(olcrm$b.handle).toLowerCase()===String(olcrm$a.handle).toLowerCase()))}`, 1);
rule('shared mailboxes: a reply goes from the mailbox, not the inbox', assets,
  /([\w$]+)=new Set\(([\w$]+)\.map\(\(\{id:([\w$]+)\}\)=>\3\)\),([^;]*?),([\w$]+)=([\w$]+)\.find\(\(\{messageChannelId:([\w$]+)\}\)=>\1\.has\(\7\)\)\?\?\6\[0\]/g,
  (_, mine, channels, id, between, association, associations, channel) => `${mine}=new Set(${channels}.map(({id:${id}})=>${id})),${between},${association}=${associations}.find(({messageChannelId:${channel}})=>${mine}.has(${channel})&&${channels}.find(olcrm$c=>olcrm$c.id===${channel})?.type!=="EMAIL_GROUP")??${associations}.find(({messageChannelId:${channel}})=>${mine}.has(${channel}))??${associations}[0]`, 1);

// What has been read, kept in step between Gmail and the CRM's Inbox, both ways, where
// GMAIL_READ_SYNC is true (gmail-read-marks.cjs, in the server): Google is asked there for the
// permission to change a message's labels too (Twenty connects Gmail to read and send alone, so a
// reply from the CRM left the email unread in Gmail). A mailbox connected before keeps working
// without it (Twenty checks the permissions only on connecting); the server asks its owner to
// reconnect it with Twenty's own banner, the one for email aliases, its wording ours to fit both.
rule('Gmail read marks: the permission, where they sync', named(server, /^engine\/core-modules\/auth\/utils\/get-google-apis-oauth-scopes\.js$/),
  `        'https://www.googleapis.com/auth/gmail.compose'
    ];`,
  `        'https://www.googleapis.com/auth/gmail.compose',
        ...process.env.GMAIL_READ_SYNC === 'true' ? [
            'https://www.googleapis.com/auth/gmail.modify'
        ] : []
    ];`, 1);
const readMarks = join(dirname(templates), 'gmail-read-marks.cjs');
rule('Gmail read marks: the server keeps them', [`${server}/main.js`], /^"use strict";\n/g, `"use strict";\nrequire(${JSON.stringify(readMarks)});\n`, 1);
rule('Gmail read marks: the reconnect banner\'s wording', catalogs.filter((path) => /^en-/.test(basename(path))),
  '," to update your email aliases:"]', '," to update its settings:"]', 1);

// one conversation, one thread, whichever way its mail came in. Twenty looks for a new email's
// thread among its own channel's mail alone (it logs "Thread inter channel detected" and goes on),
// so with a mailbox and a shared inbox at one address (Google forwarding it there) a conversation
// fell in two: an email the inbox got first opened a thread of its own when the conversation's
// earlier mail had come by the mailbox alone (from before the inbox, or one we started from the
// mailbox), and our answer from the mailbox went on in the old one (its reply card never closed). An
// inbox or IMAP channel names a thread by its first email's Message-ID (References): a new email
// whose thread its own channel doesn't know joins the thread of the email that Message-ID names,
// when the CRM has it. Gmail and Microsoft name threads by ids of their own, never a Message-ID.
rule('one thread across channels', named(server, /^modules\/messaging\/message-import-manager\/services\/messaging-message\.service\.js$/),
  'await this.enrichMessageAccumulatorWithExistingMessageThreadIds(messages, messageAccumulatorMap, messageChannelMessageAssociationsReferencingMessageThread, workspaceId);',
  `await this.enrichMessageAccumulatorWithExistingMessageThreadIds(messages, messageAccumulatorMap, [
                ...messageChannelMessageAssociationsReferencingMessageThread,
                ...await (async (olcrm$keys)=>olcrm$keys.length === 0 ? [] : (await messageRepository.find({
                        where: {
                            headerMessageId: (0, _typeorm.In)(olcrm$keys)
                        }
                    })).map((olcrm$first)=>({
                        messageThreadExternalId: olcrm$first.headerMessageId,
                        message: olcrm$first
                    })))([
                    ...new Set(messages.filter((olcrm$message)=>!existingMessagesInDB.some((olcrm$existing)=>olcrm$existing.headerMessageId === olcrm$message.headerMessageId)).map((olcrm$message)=>olcrm$message.messageThreadExternalId).filter((olcrm$key)=>typeof olcrm$key === 'string' && /^<[^<>\\s]+>$/.test(olcrm$key) && !messageChannelMessageAssociationsReferencingMessageThread.some((olcrm$association)=>olcrm$association.messageThreadExternalId === olcrm$key)))
                ])
            ], workspaceId);`, 1);

// a customer's photos stay with their email. Twenty leaves out every image it takes for part of the
// email's design (Content-Disposition inline, or a Content-ID), meaning logos and signature icons,
// but phones send photos just so (an iPhone's inline, Gmail's app with a Content-ID): Renovatio's
// customers' photos of their impressions never reached the CRM. Such an image is left out only
// when it is small (under 16 KB: icons of a signature are 1 to 5 KB, a photo from a phone 30 KB
// and up, by their inbox, 2026-12-09)
rule('a customer\'s photos stay with their email', named(server, /^modules\/messaging\/message-import-manager\/utils\/filter-importable-message-attachments\.util\.js$/),
  "const isInlineImage = attachment.isInline && contentType.startsWith('image/');",
  "const isInlineImage = attachment.isInline && contentType.startsWith('image/') && !(attachment.size >= 16384);", 1);

// an app's agent runs stay out of people's AI chat. Every run an app starts (runAgent, an agent's
// trigger) opens a conversation that Twenty made with no owner and not private, so every member
// whose role reads conversations listed each one under Recent: a reply drafter's, an announcement
// finder's, hundreds. The run's conversation is private now, as a person's own chat is, shared
// with no one; a person's own run (Settings' Test agent, no app calling) is theirs, as it is when
// it goes on in a conversation. Proposed in Twenty (twentyhq/twenty#33217, closed as a stale
// draft): the rules go once Twenty has it (core first). Workflow steps open theirs otherwise
const runConversation = named(server, /^engine\/metadata-modules\/ai\/ai-agent-execution\/services\/agent-run-conversation\.service\.js$/);
rule('agent runs out of the chat: the sharing service', runConversation,
  'const _agentconversationwriterservice = require("../../ai-history/services/agent-conversation-writer.service");\n',
  'const _agentconversationwriterservice = require("../../ai-history/services/agent-conversation-writer.service");\nconst _agentchatsharingservice = require("../../ai-chat/services/agent-chat-sharing.service");\n', 1);
rule('agent runs out of the chat: a new run\'s conversation is private', runConversation,
  `                work: (scope)=>scope.upsert({
                        name: 'agentChatThread',
                        values: {
                            id: threadId,
                            title
                        },
                        conflictPaths: [
                            'id'
                        ]
                    })
            });`,
  `                work: async (scope)=>{
                    await scope.upsert({
                        name: 'agentChatThread',
                        values: {
                            id: threadId,
                            title
                        },
                        conflictPaths: [
                            'id'
                        ]
                    });
                    await this.sharingService.makeUnownedThreadPrivate({
                        workspaceId,
                        threadId,
                        transactionScope: {
                            workspaceId,
                            executeRawQuery: scope.executeRawQuery,
                            afterCommit: scope.afterCommit
                        }
                    });
                }
            });`, 1);
rule('agent runs out of the chat: injected', runConversation,
  `    constructor(threadRepository, conversationWriterService, streamRecoveryService, turnStreamService, waitingRunService, agentRunJobScopeService){
        this.threadRepository = threadRepository;`,
  `    constructor(threadRepository, conversationWriterService, streamRecoveryService, turnStreamService, waitingRunService, agentRunJobScopeService, sharingService){
        this.sharingService = sharingService;
        this.threadRepository = threadRepository;`, 1);
rule('agent runs out of the chat: injected (its type)', runConversation,
  `        typeof _agentrunjobscopeservice.AgentRunJobScopeService === "undefined" ? Object : _agentrunjobscopeservice.AgentRunJobScopeService
    ])
], AgentRunConversationService);`,
  `        typeof _agentrunjobscopeservice.AgentRunJobScopeService === "undefined" ? Object : _agentrunjobscopeservice.AgentRunJobScopeService,
        typeof _agentchatsharingservice.AgentChatSharingService === "undefined" ? Object : _agentchatsharingservice.AgentChatSharingService
    ])
], AgentRunConversationService);`, 1);
rule('agent runs out of the chat: making one private', named(server, /^engine\/metadata-modules\/ai\/ai-chat\/services\/agent-chat-sharing\.service\.js$/),
  '    async getThreadObjectMetadata(workspaceId) {\n',
  `    async makeUnownedThreadPrivate({ workspaceId, threadId, transactionScope }) {
        const objectMetadata = await this.getThreadObjectMetadata(workspaceId);
        await this.privateRecordSystemWriteService.setRecordsPrivacy({
            workspaceId,
            objectMetadataId: objectMetadata.id,
            recordIds: [
                threadId
            ],
            isPrivate: true,
            transactionScope
        });
    }
    async getThreadObjectMetadata(workspaceId) {\n`, 1);
rule('agent runs out of the chat: a person\'s own run is theirs', named(server, /^engine\/metadata-modules\/ai\/ai-agent-execution\/services\/agent-run\.service\.js$/),
  'if (isContinuingConversation && (0, _isuserauthcontextguard.isUserAuthContext)(executionContext.authContext)) {',
  'if ((isContinuingConversation || !(0, _utils.isDefined)(callerApplication)) && (0, _isuserauthcontextguard.isUserAuthContext)(executionContext.authContext)) {', 1);

// the client's name goes in before anything reads those files: first thing in Twenty's server, its
// worker and its commands
const entries = ['main.js', 'queue-worker/queue-worker.js', 'command/command.js'].map((path) => `${server}/${path}`);
const runtime = join(dirname(templates), 'runtime.cjs');
rule('client name at start', entries, /^"use strict";\n/g, `"use strict";\nrequire(${JSON.stringify(runtime)});\n`, 3);

// translations are data: the name must be gone from all of them
for (const [name, paths] of [['web app', catalogs], ['emails', named(emails, /^locales\/generated\/[^/]+\.m?js$/)], ['server', named(server, /^engine\/core-modules\/i18n\/locales\/generated\/[^/]+\.js$/)]]) {
  const left = paths.filter((path) => /\bTwenty\b/.test(read(path)));
  report.push(`${left.length ? '✗' : '✓'} no Twenty left in ${name} translations${left.length ? `: ${left.map((path) => basename(path)).join(', ')}` : ''}`);
  if (left.length) failures.push(`${name} translations`);
}

console.log(report.join('\n'));
if (failures.length) {
  console.error(`\n${failures.length} rule(s) found something else than expected: Twenty changed there.`);
  process.exit(1);
}

// A changed file of the web app takes a name of its own (Twenty's plus our version), and so does
// every file that names one, up to index.html, which is never kept: browsers keep a file by its name
// (Cloudflare lets them for hours), so under Twenty's name people would go on running the old one.
const version = readFileSync(new URL('./VERSION', import.meta.url), 'utf8').trim().replace(/^.*-olcrm\./, 'olcrm');
// a file's name as another names it (some have dots: index.module-….js)
const reference = /[\w$.-]+\.(?:js|css)\b/g;
const renamed = new Map();
const rename = (path) => renamed.set(basename(path), basename(path).replace(/\.(js|css)$/, `-${version}.$1`));
for (const path of contents.keys()) if (path.startsWith(`${front}/assets/`) && /\.(js|css)$/.test(path)) rename(path);
const chunks = inDir(`${front}/assets`, (path) => /\.(js|css)$/.test(path));
for (let more = true; more; ) {
  more = false;
  for (const path of chunks) {
    if (renamed.has(basename(path))) continue;
    if ([...read(path).matchAll(reference)].some(([name]) => renamed.has(name))) {
      rename(path);
      more = true;
    }
  }
}
for (const path of [...chunks, `${front}/index.html`]) {
  const before = read(path);
  const after = before.replace(reference, (name) => renamed.get(name) ?? name);
  if (after !== before) contents.set(path, after);
}
for (const [path, content] of [...contents]) {
  const name = renamed.get(basename(path));
  if (!name || dirname(path) !== `${front}/assets`) continue;
  contents.delete(path);
  contents.set(join(dirname(path), name), content);
  rmSync(path);
}
console.log(`${renamed.size} files of the web app renamed (-${version})`);

// write (a file with the client's name or logo also as its template, for runtime.cjs), then make
// sure every changed script still parses
const scratch = mkdtempSync(join(tmpdir(), 'brand-'));
const withName = [];
for (const [path, template] of contents) {
  const content = template.split(NAME).join(brand.name).split(LOGO).join('').split(ICON).join(icon);
  if (content !== template) {
    const copy = join(templates, relative(root, path));
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, template);
    withName.push(relative(root, path));
  }
  writeFileSync(path, content);
  if (!/\.m?js$/.test(path)) continue;
  // the web app's chunks are ES modules whatever their extension says
  const checked = path.startsWith(`${front}/`) ? join(scratch, `${basename(path)}.mjs`) : path;
  if (checked !== path) copyFileSync(path, checked);
  execFileSync(process.execPath, ['--check', checked], { stdio: 'inherit' });
}
mkdirSync(templates, { recursive: true });
// (assets: where runtime.cjs puts the client's logo file, beside the web app's own)
writeFileSync(join(templates, 'manifest.json'), `${JSON.stringify({ root, assets: relative(root, `${front}/assets`), placeholder: NAME, name: brand.name, logoPlaceholder: LOGO, iconPlaceholder: ICON, icon, files: withName }, null, 2)}\n`);
console.log(`\n${contents.size} files branded and checked, ${withName.length} of them name the client`);

// what still names Twenty's sites in the web app (admin settings, by design)
const left = new Map();
for (const path of walk(`${front}/assets`).filter(code)) {
  for (const [url] of read(path).matchAll(/https?:\/\/[a-z0-9.-]*twenty[a-z0-9.-]*\.[a-z]+[^"'`\s)]*/gi)) {
    left.set(url, [...(left.get(url) ?? []), basename(path)]);
  }
}
if (left.size) console.log(`still in the web app:\n${[...left].map(([url, where]) => `  ${url}  (${[...new Set(where)].join(', ')})`).join('\n')}`);
