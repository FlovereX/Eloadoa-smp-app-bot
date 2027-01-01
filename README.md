## Application moderation (v2.8.0)
 
The website must deploy the matching SMP moderation API first. The website environment variable `SMP_REAPPLICATION_COOLDOWN_DAYS` defaults to `7` (whole days, 0 to disable future cooldowns, maximum 365). Denial records store the deadline; later config changes do not rewrite it. A new website form is a draft until its private receipt is claimed with `/claimapplication`. An authenticated Discord account with a live cooldown or pending application cannot claim another pending application. Existing applications and cards remain intact. The anonymous website form cannot verify identity until claim; typed names are never used for cooldowns.
 
Staff can use **Request Information**, **Staff Notes** (append-only in Discord, full notes on website), and **Refresh** on the existing card. Applicants find the latest staff question and denial reason/deadline in `/application`, and respond with `/applicationreply reference:… response:…`. Staff cannot accept a new unclaimed application or one awaiting an answer. Only the latest question and answer are stored. With `SMP_NOTIFY_APPLICANTS=true`, the bot sends best-effort private decision and information-request DMs. Existing review cards refresh automatically. No Minecraft plugin update is required.
 
# Eloadoa Network Bot

[Terms of Service](TERMS.md) · [Privacy Policy](PRIVACY.md)

Discord companion for Eloadoa SMP. Builds on the original website application bot; it is still a standalone Node.js process using the existing FlovereX site API. The basic Discord features need no inbound port, database, bot token reset, Minecraft plugin, or RCON access. The optional EloadoaBridge plugin adds live game data and identity linking over a private network.

## Commands

| Command | Purpose |
| --- | --- |
| /connect | Java and Bedrock connection instructions |
| /status | Live Java proxy reachability, reported player count, and response time |
| /apply | Application and rules links |
| /foreman | Live community project progress (or guide when unavailable) |
| /guilds | Live guild XP leaderboard (or guide when unavailable) |
| /link | Private, one-time Minecraft linking code |
| /linked | View your linked Minecraft UUID and name |
| /unlink confirm:true | Remove your account link (does not revoke access) |
| /claimapplication code | Privately claim your website application receipt |
| /application | Private status of your claimed applications |
| /applications | Private staff-only application counts and queue |
| /applicationsync | Force an in-place review-card reconciliation (staff only) |
| /help | Command directory |
| /terms, /privacy | Public policy links (private response) |
| /support | Private support guidance |
| /mydata | Your Discord ID and active Minecraft link, not application answers |
| /datarequest type:access/correction/deletion confirm:true | Send a private request card to staff |

Commands are scoped to the configured Discord guild and responses are private to the caller. Detailed review cards remain in the configured staff-only channel. Review cards include Accept and Deny controls, an optional denial reason modal, bounded applicant text, staff decision labels, and website-state reconciliation. The bot uses gold/green/purple Eloadoa-themed embeds.

## Upgrade an existing installation

1. Stop the old bot. Back up the existing .env and data/posted-applications.json. The bot automatically reads its old array-of-IDs format, then writes the new versioned state on the next successful change. Do not delete the state file or run two instances simultaneously.
2. Update the repository; keep the existing application token, site API key, Discord guild/channel IDs and staff role ID.
3. Use Node.js 22 or 24 (the bot is tested on both). Node.js 20 no longer receives security fixes. Install exactly the locked dependencies with npm ci.
4. Compare .env.example with your current .env. Add the public Velocity hostname/IP (not a Paper backend), Java port 6868 and Bedrock 19132. The legacy host:port notation still works; explicit SMP_JAVA_PORT overrides it. Leave the address unset if it should not yet be shared with Discord members.
5. In Discord, make the application channel private: deny View Channel for @everyone and allow only reviewers and the bot. Give the bot View Channel, Send Messages, Embed Links, and Read Message History. Set SMP_BOT_STAFF_ROLE_ID to your reviewer role, or leave empty to require Manage Server.
6. Keep the bot and applications.commands scopes on the Discord installation. No privileged Members intent is needed. Set SMP_NOTIFY_APPLICANTS=false to disable optional claimed-account DMs.
7. Run npm test, then npm start. Commands are registered only in the configured Discord guild; unrelated guild commands belonging to the app are preserved.

## Privacy and support (2.2.0)

No new environment variables or Minecraft JAR are required. All five new commands are guild-scoped and replies are ephemeral.

- `/terms`, `/privacy`, and `/support` link to the current published policies and explain how to reach staff privately.
- `/mydata` shows only the invoking user's Discord ID and their active, authenticated Minecraft account link (if available). It cannot safely export website application answers because /mydata is not a full application export. Use /application for your claimed review status.
- `/datarequest` requires a request type and explicit confirmation. The bot posts only a Discord user ID, request type, random reference and date in the existing private application-review channel. No new local data store, free-text intake, automatic deletion or DM is introduced.
- Reviewers must verify identity privately, process the request in the applicable website, Discord review cards, account-link store and other retained records, and communicate the outcome. Only then select **Handled: remove request card**. The button removes the card itself; it does not perform any deletion on another system.
- The request feature fails closed if @everyone or explicit non-reviewer roles or members can view the review channel. Set the existing reviewer role (or Manage Server fallback) appropriately and review Discord administrator access. Use role-based staff access rather than per-member View Channel overrides. The bot's own managed role and user are allowed.
- Requests are limited to one per member per ten minutes, plus a global 15 per minute, within the running process. Rate limits reset on restart; Discord retains successfully sent request cards.
- Do not send application data to a requester based on a self-reported username alone. Confirm infrastructure encryption at rest, establish a retention/deletion procedure, and ensure the website rejects underage applicants before verification.

## Discord bot profile status

Enabled by default, even without a dedicated status channel. The bot displays a Watching activity with the reported proxy player count, an online-with-unknown-count activity, or an idle presence with an unreachable/unavailable query message. With no query configured, it displays Eloadoa SMP and /apply. The existing query interval (60 seconds by default) and shared cache are reused; no extra Discord gateway intents, new ports, private player identities, or application data are needed. Set `SMP_PRESENCE_ENABLED=false` to turn off profile updates.

The `/status` command now displays the same live network information and links as the status board, but keeps its separate private response and footer. Proxy results do not prove that Bedrock, the SMP backend or every server is reachable. Existing status messages retain their original identifier and are updated in place.

## Automatic Discord server status

1. Create a separate text channel such as `#server-status`. Allow everyone to view it, deny normal members Send Messages, and allow the bot View Channel, Send Messages, Embed Links and Read Message History.
2. Enable Discord Developer Mode and copy the channel ID. Add these to your existing bot .env (keep your existing secrets):

```dotenv
SMP_STATUS_CHANNEL_ID=YOUR_STATUS_CHANNEL_ID
SMP_STATUS_INTERVAL_MS=60000
SMP_SERVER_IP=YOUR_PUBLIC_VELOCITY_HOST
SMP_JAVA_PORT=6868
SMP_BEDROCK_PORT=19132
```

If the bot cannot query its own public address from the private network, set `SMP_STATUS_QUERY_HOST` and `SMP_STATUS_QUERY_PORT` to the **private Velocity** destination. This never changes the public join address shown to members.

Restart the bot. It creates one status card, edits it every 60 seconds, remembers its message ID across restarts and recreates it if deleted. It reports Java proxy reachability and reported player count, not proof that Bedrock or every backend is online. With a fresh game snapshot, it separately shows Eloadoa backend player count (including the hub). Seven Crowns is intentionally on hold. Back up `data/status-message.json`.

## Optional private Minecraft bridge

Use the Java 21 `EloadoaBridge-0.1.0.jar` from the 2.1.0 release (also in `dist/`). Install it on the **Eloadoa SMP Paper 1.21.11 backend only**. Keep the existing Foreman Skript, EloadoaGuilds and EloadoaCore untouched. No RCON or database credentials required.

Before enabling, ensure Velocity online-mode/modern forwarding and Floodgate are correctly configured, the backend is reachable only by the trusted proxy, and clocks are synchronized. Never open TCP 9191 to the public internet. HTTP on this private segment is authenticated with HMAC, not encrypted; if the network is not trusted, use a protected tunnel instead. Do not reuse the Velocity forwarding secret, Discord token, or site key. Private IPs may be translated by the container network; confirm the actual source address seen by the bot.

1. Allocate private TCP port 9191 on the bot container, accessible only from the Eloadoa Paper container. Generate a secret locally: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
2. Add to the bot .env:

```dotenv
SMP_BRIDGE_ENABLED=true
SMP_BRIDGE_BIND=0.0.0.0
SMP_BRIDGE_PORT=9191
SMP_BRIDGE_ALLOWED_IP=ACTUAL_PRIVATE_PAPER_SOURCE_IPV4
SMP_BRIDGE_SECRET=YOUR_GENERATED_64_HEX_SECRET
SMP_ENABLE_JAVA_ACCEPTANCE=false
# Optional, different from review and status:
SMP_ANNOUNCEMENT_CHANNEL_ID=
```

3. Stop Eloadoa Paper, upload the JAR into plugins/, start it once to generate `plugins/EloadoaBridge/config.yml`, stop it, and edit:

```yaml
enabled: true
endpoint: "http://PRIVATE_BOT_IPV4:9191"
secret: "SAME_GENERATED_SECRET"
interval-seconds: 30
foreman: true
guilds: true
linking: true
```

Enable linking only after verifying proxy authentication and Floodgate/Java identities. Existing player's actual server-authenticated UUID is used, not their form-entered gamertag. Restart the bot and then Paper; wait about 30–60 seconds. Use /foreman and /guilds in Discord, /link in Discord and /discordlink with its code in Minecraft. Test a Java and a Floodgate account. The optional announcement channel sends new Foreman phase unlocks and guild milestones from a baseline (not historical spam). It does not deploy WorldEdit builds. A failed send may miss a milestone; persisted high-water marks avoid repeats.

The bridge reads Foreman v2 variables and schema 2/3 guild files and exports only aggregate materials, phase, guild name/tag/XP/member count, and a player count. Absent/incompatible data is shown as unknown, and snapshots older than two minutes are discarded. No player member list or player inventory is published. Keep the secret and server logs private; link codes are single-use and expire in ten minutes.

**Linking is not automatic admission.** A separate verification server is optional. Without one, staff verify Minecraft ownership manually before granting access. Claiming an application proves the Discord association, not Minecraft identity. Unlinking does not change server access.

Back up `data/account-links.json`, `data/milestones.json`, and the existing application/status state. No tokens or live state belong in GitHub.

Build the Paper plugin with Java 21 and `mvn -f bridge/pom.xml clean verify`; output is `bridge/target/EloadoaBridge-0.1.0.jar`.

## Application decisions and whitelist safety

The website remains the source of truth. GET /api/smp-applications retrieves review records. The new authenticated POST /api/smp-applications/discord performs claim, private status, and conditional staff review operations. It never runs a whitelist command. The bot never falls back to the old PUT endpoint. Keep SMP_ENABLE_JAVA_ACCEPTANCE=false; the legacy flag is rejected.

Java and Bedrock review decisions are supported. Staff manually verify identity and manage access on the correct backend. Optional status DMs target only the claimed Discord ID, never a self-reported username. They omit application answers, denial reasons and credentials.

## Reliability and deployment

- One poll at a time, default 20 seconds between completed polls. HTTPS only, credential-safe redirects, a bounded API timeout, and response validation.
- The website remains authoritative. The bot rechecks status before mutating and serializes same-application decisions in this process. The website review endpoint uses an atomic pending-state comparison; current website staff UI also submits the expected prior status. Run one bot instance. A timed-out write is not automatically retried.
- Review-card IDs and statuses are saved atomically, with legacy state migration. Pending cards are reconciled on restart and after website decisions. Paginated private review history is used to recover interrupted posts and legacy IDs; unrecoverable legacy cards are not reposted, and manually deleted cards are not automatically rebuilt. Only known cards are redacted when their website record is deleted.
- Review data is private; the bot stores only application IDs, message IDs and status, not applicant answers. Staff remain responsible for configuring role permissions, removing obsolete old cards, and the data retention policy.
- Status is a direct Minecraft Java server-list ping of the configured Velocity proxy, with a 4.5s timeout and 15s shared cache. It measures reachability from the bot host, not every backend or the separate Bedrock transport. With the optional bridge, guilds and Foreman show live data; otherwise they fall back to guides. Seven Crowns remains on hold.
- Keep credentials in .env; never share them in Discord, GitHub, or logs.

## Testing

Run npm ci and npm test. Tests use simulated website and Discord objects plus a local fake Minecraft TCP server; no Discord token, live site mutation, or live Minecraft connection is needed.

After deploying, check:
- Slash commands in your guild. Confirm /connect uses the correct public address.
- /status from your actual bot host; test it when Velocity is running and stopped.
- /applications as staff and as a regular member, including outside the private channel.
- A disposable pending test application: review, deny with a reason, restart and confirm no duplicate card.
- Keep legacy acceptance disabled when using verified linking. Do not expose Bedrock acceptance through the old website endpoint.

## Verification-only server (2.3.0)

An optional separately authenticated Paper server lets new applicants link their accounts without entering survival. See [verification setup](bridge/VERIFICATION.md). Linking is not staff approval or a whitelist grant. Keep legacy whitelist grants disabled.

## Verification lobby menu (2.4.0)

EloadoaBridge 0.3.0 adds /verify and /verification on the verification-only Paper server. See [menu setup and testing](bridge/VERIFICATION.md#verification-lobby-menu). The bot 2.4.0 provides a signed UUID-only link status endpoint. Website submission/review status remains unsynchronized until verified application binding is deployed. The menu never grants whitelist access.

## Website application sync (2.5.0)

Deploy the matching website changes before updating the bot. Existing `SMP_SITE_BASE_URL` and `SMP_BOT_API_KEY` are reused; no inbound port or verification lobby is needed. Keep `SMP_ENABLE_JAVA_ACCEPTANCE=false`. The bot never calls the old acceptance PUT endpoint.

1. Applicant completes the website form, saves the one-time 7-day receipt and runs `/claimapplication code:<receipt>` in the official Discord. Use `/application` for private status. Old applications and expired receipts require manual staff support; do not guess identities from usernames.
2. Staff review cards in the private Discord review channel or website reviewer portal. Java and Bedrock acceptance records the decision only. Staff separately check Minecraft identity and configure the whitelist.
3. The website remains authoritative. Polling reconciles cards; optional `SMP_NOTIFY_APPLICANTS=true` sends best-effort status DMs on recorded pending-to-final transitions for claimed accounts only. No historical DM batch and no privileged Members intent.
4. Keep the current SMP bridge for live status, Foreman, guilds and optional links. Disable `SMP_VERIFY_BRIDGE_ENABLED` if not using a separate verification server.

Test with a fresh application, a second Discord account, a reused/expired code, both review interfaces, and a non-whitelisted player. A recorded acceptance must not grant access.

## Staff-confirmed access (2.6.0, bridge 0.4.0)

No verification lobby is required. Review approval, claimed Discord identity, and Minecraft access remain separate. Before granting access, staff must independently verify that the applicant controls the exact Minecraft identity. A typed username, an application claim code, or a UUID lookup alone does not prove ownership.

1. Back up the SMP whitelist and bot data. Install `dist/EloadoaBridge-0.4.0.jar` on the **Eloadoa SMP Paper backend only**, replacing the older bridge JAR. Preserve the existing bridge configuration. Do not change Velocity forwarding or expose any backend ports.
2. Generate a new 64-character hexadecimal secret locally (`openssl rand -hex 32`). Set `SMP_ACCESS_ENABLED=true`, `SMP_ACCESS_SECRET` and `SMP_ACCESS_STAFF_ROLE_ID` in the bot .env. The bridge must already be enabled with an exact private SMP source IP. Keep `SMP_ENABLE_JAVA_ACCEPTANCE=false`.
3. Add `access-enabled: true` and `access-secret: "<same new secret>"` to the SMP bridge config.yml. Keep `mode: smp` and whitelist enabled. Restart both services.
4. In the original private staff review channel, use `/whitelist check` with the exact UUID and edition. Test add/remove with a manually verified **non-operator** test account. Confirm the button for mutations. Java-linked Bedrock accounts use the Java UUID; unlinked Floodgate accounts use their actual Floodgate UUID. Do not invent or derive an identity from a typed name. Confirm actual membership and login through Velocity before granting live access. UUID-only entries for never-seen accounts may have no display name; inspect the UUID rather than guessing from a name.
5. Optional: provide the accepted, claimed application ID on add. On a confirmed new grant, and when applicant notifications are enabled, the bot attempts a welcome DM to that exact claimed Discord account. Staff must independently match the UUID to the application; the bot does not establish that binding. Whitelist membership does not prove login access, and removing membership does not necessarily kick an already-connected player.
6. Optional: create an **Application Approved** role with zero guild permissions and no channel-specific overwrites, below the bot's highest role. Set `SMP_APPROVED_ROLE_ID` and give the bot Manage Roles. The bot grants this cosmetic role to claimed accepted applicants, including existing accepted applicants, at most five per poll. It does not automatically revoke roles; manually remove obsolete grants and clear the setting if you need to suppress future grants. Accepted role holders may be reconciled again on bot restart. It never grants Minecraft access.

Access is separated from snapshot/link authentication; requests and replies are signed with the new key and limited to the existing private SMP IP. No RCON or arbitrary command endpoint. Jobs expire, are delivered once, and are not retried after timeout/restart. If acknowledgement is missing, check Paper membership before retrying. The local audit file defaults to `data/access-audit.jsonl` and records staff ID, Minecraft UUID, edition, optional application reference, timestamps and outcomes. Restrict access, back it up securely, and include it in privacy/retention procedures. Do not enable the access feature unless the bot and SMP host share a trusted private network and synchronized clocks.

## Review-card access controls (2.7.0)

Bot-only update. Keep EloadoaBridge 0.4.0 and the existing private bridge, access-specific keys, staff role, and enabled SMP whitelist. No new ports or environment variables are required. Do not enable legacy automatic acceptance.

- Accepted review cards display the link associated with the claimed Discord ID. The bot refreshes known cards during its existing website poll. No automatic whitelist grants are made.
- **Grant Access** resolves the UUID from the authenticated Minecraft link. Java submissions must match the verified Java name (case-insensitive); staff must verify the displayed linked account against the application for Bedrock, including Java-linked Bedrock. Staff confirm the exact account and the bot rechecks the application/link at confirmation time.
- **Refresh Status** queries Paper and displays the time of the last check. A record of a grant is not a live membership check. If Paper is unreachable or any result is ambiguous, membership is not asserted.
- **Revoke Access** targets only a new grant confirmed through these application-card controls. The original UUID remains recorded even if the applicant unlinks or relinks. Previously whitelisted or manually granted UUIDs are not adopted or automatically revoked. Use the existing staff-only manual UUID commands for them.
- A pending mutation is saved before dispatch. An uncertain grant remains reserved and blocks a second card grant or automatic revocation. Refresh; if confirmed absent, the reservation is cleared. If still listed, staff should verify and manage it manually with /whitelist remove, then refresh. A failed or unavailable bridge cannot create a successful grant.
- The optional welcome DM goes only to the claimed account and only after a newly acknowledged grant while the link and application still match. Whitelist removal does not necessarily disconnect an online player.
- The local file `data/application-access.json` (optional override `SMP_APPLICATION_ACCESS_FILE`) contains application ID, claimed Discord ID, verified Minecraft UUID/name, link timestamp, edition and grant/reservation state. Restrict and back up this file together with the audit log and link store. Do not delete it to recover uncertain grants; reconcile Paper membership first. Review/deletion requests involving this data must be handled privately. Missing or corrupt grant records are not reconstructed by guessing; use manual access commands when necessary.

Restart the bot with auto-update enabled. Existing known accepted cards should gain the new buttons on polling. Test with an accepted, claimed and linked non-operator account: refresh, confirm grant, check actual membership, revoke, and confirm membership is absent; then test unlink/relink and a canceled confirmation. Do not test access changes on administrator accounts.

## Startup application reconciliation (2.7.1)

Restarting or updating the bot automatically refreshes its existing review cards in place from the website and current account/access state. All known cards (pending, accepted and denied) are eligible, including accepted applications awaiting access. Template changes, changed application answers, and new account links are detected even when the website timestamp does not change. Previously confirmed grants and account links remain in their existing private state files. No review decision, link or whitelist grant is created or changed by the card refresh itself; existing optional approval-role reconciliation continues as before.

- Known messages are refreshed in batches of up to 20 operations per poll. If a card fails, other cards continue; failed operations are retried fairly.
- Unresolved applications are matched to exact bot-authored application IDs in the configured private review channel. History is paginated in batches of up to 300 messages per poll, including cards older than the latest 100 messages. New pending cards wait for the required history scan rather than risk duplication. Existing accepted/denied cards found in history are recovered in place, not reposted. Unknown historical decisions with no recoverable card are not newly posted.
- A posting reservation is saved before Discord sends a new pending card. If sending or the final state write is interrupted, the bot attempts recovery; it uses a stable enforced Discord message nonce as an extra short-window deduplication measure. A failed write before posting prevents the send.
- Known deleted or redacted cards remain tombstoned and are never automatically recreated, including on a forced sync. Old legacy IDs with no recoverable cards are not reposted. The synchronizer does not edit other users' messages or infer identities from names.
- Use `/applicationsync` in the private review channel as an authorized reviewer to queue a forced refresh. No restart is required. Large backlogs may take multiple polling cycles. Do not delete the local `data/posted-applications.json` to force a refresh.
- Back up the complete bot data directory before updating. The schema-2 state file now supports posting/deleted states; if rolling back to an earlier bot that does not recognize them, restore a compatible backup and verify the review channel before restarting. Maintain one running bot instance and preserve the same Discord application, review channel and website credentials.

No new bridge JAR, environment variables or ports are required. Test a pending application, an already accepted linked application, and a card-managed grant across a bot restart. Confirm the original Discord message IDs and decisions remain unchanged, then run /applicationsync.


## SMP maintenance (bot 2.10.0, bridge 0.5.0)

Install EloadoaCore 0.1.3+ and EloadoaBridge 0.5.0 **only on the SMP Paper backend**. Keep the separate verification bridge and Velocity untouched. Update the bot and restart it using its existing environment. No additional env values or new secrets are necessary. The existing `SMP_STATUS_CHANNEL_ID` and optional `SMP_ANNOUNCEMENT_CHANNEL_ID` are reused; both channels must allow View Channel, Send Messages, Embed Links and Read Message History. Existing bridge settings remain unchanged.

Core controls `/shutdown 5m`, `/shutdown cancel`, `/shutdown status`, and `/maintenance on/off/status` locally. Bridge 0.5.0 sends the optional maintenance status inside existing authenticated snapshots, checking for a state change every two server seconds and retrying failed deliveries. The bot checks for transitions every three seconds, best effort, and updates the original status board and configured presence. The normal heartbeat continues even when Core is absent. The status card still separately reports Java proxy reachability; it does not claim a backend is down merely because the deadline passed or a snapshot expired. When fresh telemetry returns, it supersedes remembered maintenance. Bot restarts remember transition state in `data/maintenance.json` (optional path override: `SMP_MAINTENANCE_STATE_FILE`). Back it up with existing bot data. As of bot 2.12.0, one temporary announcement is reconciled across transitions; a channel failure does not prevent state persistence. Rapid changes and disconnected periods may still miss a notice. No Discord interaction can trigger a shutdown or alter a maintenance lock.

Testing: schedule and cancel a countdown with a non-OP tester already connected, check the status card and announcements, and verify the same board remains in place. Test maintenance on/off, then finally a real shutdown after backups. The prior lock is restored on cancel. A completed shutdown or process restart during countdown leaves the admission lock active until staff run `maintenance off`. With the backend disconnected, wait for a stale snapshot and verify the status describes last-known maintenance rather than claiming the whole network is down. The bot keeps the old bridge and current application/access APIs backward compatible.


## Fresh-arrival maintenance waiting (bot 2.11.0, bridge 0.6.0)

Update the bot and replace EloadoaBridge on **both the SMP and verification Paper backends** (keep the existing configuration and data files). Velocity requires EloadoaCore 0.1.5; Paper Core 0.1.4 or newer provides readiness. No new port, secret, Discord permission or website deployment is needed. Enable the real SMP whitelist. Keep the backend ports private and modern Velocity forwarding enabled. The existing SMP bridge and verification bridge must use their respective distinct private source IPs and secrets. Verify mode must remain enabled on the verification backend.

The SMP sends a signed list of up to 2,000 non-profile-banned whitelisted UUIDs in its normal snapshots. The private bot cache is stored at data/wait-admissions.json (optional SMP_WAIT_ADMISSIONS_FILE override). This is not included in shared status data, shown in Discord, or accessible through a public endpoint. It is eligibility for waiting only, not a current access decision. The cache is overwritten by a new snapshot; it stops qualifying players after 24 hours or when the snapshot is missing, malformed, or reports whitelist disabled. The verification backend can ask only for an authenticated player's UUID through the relay, receiving a signed single-result response. It does not receive the roster. A live private SMP ping and explicit readiness marker are needed before returning; all ordinary Minecraft admission checks still apply.

Start the SMP and bot while online and allow at least one normal snapshot interval (typically 30 seconds) before testing. Players previously whitelisted can wait after a fresh connection to verify while the SMP is down or locked. Players with no confirmed cache membership remain in verification and can use /smpwait join to retry when appropriate. Existing displaced players can still wait if the bot is unavailable. The verification bridge config option maintenance-wait-enabled defaults to true on both backends; set it false to disable the new snapshot or relay separately. Keep the private cache and backups restricted to operators, do not commit them, and include them in data correction/deletion procedures.


## Temporary maintenance notice (bot 2.12.0)

This is a bot-only upgrade. Restart after pulling the update; no new environment values, secrets or Minecraft JARs are needed. Keep the configured announcements channel and the existing maintenance state file. The bot posts one maintenance notice, edits it when the countdown, lock or readiness changes, and removes it about two minutes after a fresh signed report confirms the SMP is open (including a canceled shutdown). If the scheduled time passes without a new report, the notice says readiness is unconfirmed rather than printing an outdated countdown. A new maintenance incident during the two-minute grace period reuses the existing notice. The status board, presence and community milestone announcements are unchanged.

The existing data/maintenance.json file migrates from schema 1 automatically and stores the notice ID and reservation so restarts do not intentionally send duplicate messages. Delivery failures are retried with a delay; failed recovery scans stop rather than risk duplicates. Keep the bot online for timely edits/deletion. The bot needs View Channel, Send Messages, Embed Links, and Read Message History in the announcements channel. It can delete its own messages without Manage Messages. If you change the configured channel, the bot will not delete a notice from the old channel.

### Remove the old maintenance announcements

A Discord administrator can use `/maintenancecleanup confirm:false` in the configured announcement channel to preview matches, then `/maintenancecleanup confirm:true` to remove them. This matches only the exact original bot-authored shutdown scheduled/canceled and maintenance started/ended messages, never the new marked live notice, other bot announcements, or human messages. It scans up to 500 recent messages and deletes at most 50 per invocation, with a time bound. If the command returns a continuation message ID, use the optional `before` parameter to scan further back. If any deletion fails, repeat the scan after checking permissions. Ordinary Discord message deletion is permanent; preview before confirming. No prior maintenance records are deleted automatically during migration.


## Community feeds (bot 2.14.1, bridge 0.8.1)

Update EloadoaBridge **on Eloadoa SMP Paper only**. Keep the old configuration and add the feeds block shown below. The verification backend can keep 0.6.0, and Velocity and EloadoaCore need no update. Existing private bot endpoint, signing keys and exact SMP allowed source IP are reused. Feed channel IDs in the bot .env are individually opt-in, distinct from review, status and announcements. The existing bot will start unchanged if no feed IDs are filled in.

| Bot environment variable | Channel | Feature |
| --- | --- | --- |
| SMP_CHAT_CHANNEL_ID | server-chat | Public two-way cross-platform chat |
| SMP_PROJECT_CHANNEL_ID | community-project | Persistent live Foreman board and project milestones |
| SMP_AUCTION_CHANNEL_ID | auctions | Trusted auction-summary adapter |
| SMP_DEATH_CHANNEL_ID | server-deaths | Public death summaries |
| SMP_ACHIEVEMENT_CHANNEL_ID | server-achievements | Announced vanilla advancements, no recipe spam |
| SMP_BUG_REPORT_CHANNEL_ID | bug-reports | Private staff bug cards |
| SMP_STAFF_ALERT_CHANNEL_ID | staff-alerts | Trusted staff-alert adapter |
| SMP_SERVER_CONSOLE_CHANNEL_ID | server-console | Startup and narrow bridge diagnostics, no raw console |

Grant the bot View Channel, Send Messages, Embed Links and Read Message History in each configured channel. **Bug reports, staff alerts and console must be staff-only**. Deny @everyone View Channel; allow only the configured staff role, this bot and administrators. The strict same-channel privacy guard rejects unexpected explicit view grants (including other bot roles or members). If needed, create a separate private bug review channel rather than reusing a public discussion channel. All other channels are intended for public community feeds. Announcing a death or advancement does not include coordinates, inventory or private messages.

On SMP only, add to plugins/EloadoaBridge/config.yml (turn on only what you actually configured):
```yaml
feeds:
  enabled: true
  worlds: [world, world_nether, world_the_end]
  chat: true
  mirror-public-chat: true
  death: true
  achievement: true
  bug: true
  auction: false
  alert: false
  lifecycle: true
```
Confirm these are your actual survival world names. Hub, verification and Seven Crowns are excluded. Paper feeds default off even after updating.

- Upgrade the bot before replacing the SMP bridge JAR. Keep existing secrets and config.yml. Set feeds.mirror-public-chat: true to mirror ordinary public Minecraft messages; the default is false. The bridge only mirrors uncanceled Paper chat with the complete online audience and console, known plain text, and an authenticated whitelisted sender in configured survival worlds. Guild /gc, whispers /w and direct command-based party/staff chat are not captured. Recipient-restricted chat and vanished senders are suppressed. Re-test before installing additional chat/channel plugins: plugins that disguise private chat as globally visible public events are not supported. Paper's synchronous ChatEvent is deliberately registered only when this feature is enabled, to safely inspect final audiences and Bukkit moderation state; the HTTP request runs off-thread.
- Discord /mcchat and optional regular messages both require a verified link, current Discord membership (no timeout, view/send permission), an active SMP whitelist entry, no Minecraft profile ban, an existing SMP player record, EssentialsX unmuted state and eloadoabridge.chat permission. Online permission checks use Bukkit; offline checks use the installed LuckPerms API with server/static context (apply chat denials globally or in server context, not only a world). Users must have joined SMP at least once for offline moderation checks. IP-only bans cannot be checked for an offline address. Missing moderation/account data fails closed. Incoming messages are labeled [Discord] with Discord display name and linked Minecraft name and go to eligible survival worlds only. No remote commands or chat echo.
- Set SMP_CHAT_DISCORD_MESSAGES=true to relay ordinary text in server-chat; enable Message Content Intent in the Discord developer portal first. Bot/webhook/system messages, attachments, other channels and unlinked accounts are ignored. Inform players that public messages in this channel and ordinary SMP public chat are shared before enabling. Give the bot Add Reactions in this channel so it can mark messages it could not relay: 🔗 not linked, ⏳ too fast, ⚠️ not allowed or longer than 240 characters. /dchat and /mcchat remain available without privileged intent. No queue acknowledgment guarantees delivery.
- Discord-to-Minecraft chat polls once per second (20 ticks), up to four queued messages per signed response. Discord membership and channel permissions are fetched afresh for each batch; distinct member checks run concurrently. Online players use the live game permission check rather than an offline lookup; offline LuckPerms checks run concurrently and time out individually. Bot 2.14.1 supports older bridge 0.8.0; bridge 0.8.1 requires the new bot. No settings or ports change. Delivery still depends on Discord API latency and server TPS.
- Minecraft chat lines sent close together share one Discord message. The bot accepts up to 300 lines a minute, the bridge sends up to 240, and bug reports and alerts have separate allowances. Refused lines are only counted in the log.
- Feed events are best-effort, rate-limited, bounded and not replayed after downtime. The chat queue expires after 30 seconds, and each message is consumed at most once. Minecraft does not report pending messages as delivered. No separate full text log is persisted by the bot.
- The Foreman board reuses signed snapshots and stores its message ID separately in data/project-message.json. Project milestone messages go to the project channel; guild events remain in server-announcements. Existing main status board, maintenance notice and application commands stay intact.

### Trusted server-side adapters

Automatic auction/anti-cheat callbacks require confirming the exact installed AuctionHouse and GrimAC versions and their supported event APIs. There is no scraping of auction inventories or console logs. The following **console-only** adapter is available for staff and trusted plugins; it posts a narrow summary, never runs code from Discord:
```
bridgefeed auction Listed 16 diamonds for $400.
bridgefeed alert New report #42; check /reportview in Minecraft.
bridgefeed lifecycle Staff confirmed backup completed.
```
Enable the corresponding feeds.auction, feeds.alert or feeds.lifecycle and their bot channel ID. To connect the existing Eloadoa Skript /report after it saves a report, optionally add this line after the record is persisted (keep the existing report command and staff notifications):
```vb
execute console command "eloadoabridge:bridgefeed alert New player report #%{_id}%. Review in Minecraft."
```
Do not include unrestricted user text, IPs, credentials or raw logs. This adapter is not an automatic auction listing or GrimAC punishment integration. The lifecycle feed sends a startup event and a narrow predefined bridge warning summary; it cannot prove a crash or report every console error. Existing maintenance/status signals cover shutdown and reopening.
