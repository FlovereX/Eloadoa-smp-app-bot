# Eloadoa Network Bot

Discord companion for Eloadoa SMP. Builds on the original website application bot; it is still a standalone Node.js process using the existing FlovereX site API. No inbound port, database, bot token reset, Minecraft plugin, or RCON access required.

## Commands

| Command | Purpose |
| --- | --- |
| /connect | Java and Bedrock connection instructions |
| /status | Live Java proxy reachability, reported player count, and response time |
| /apply | Application and rules links |
| /foreman | Community project instructions, donation and leaderboard commands |
| /guilds | Guild, friends, party and profile guide |
| /applications | Private staff-only application counts and queue |
| /help | Command directory |

Commands are scoped to the configured Discord guild and responses are private to the caller. Detailed review cards remain in the configured staff-only channel. Review cards include Accept and Deny controls, an optional denial reason modal, bounded applicant text, staff decision labels, and website-state reconciliation. The bot uses gold/green/purple Eloadoa-themed embeds.

## Upgrade an existing installation

1. Stop the old bot. Back up the existing .env and data/posted-applications.json. The bot automatically reads its old array-of-IDs format, then writes the new versioned state on the next successful change. Do not delete the state file or run two instances simultaneously.
2. Update the repository; keep the existing application token, site API key, Discord guild/channel IDs and staff role ID.
3. Use Node.js 22 or 24 (the bot is tested on Node.js 24). Install exactly the locked dependencies with npm ci.
4. Compare .env.example with your current .env. Add the public Velocity hostname/IP (not a Paper backend), Java port 6868 and Bedrock 19132. The legacy host:port notation still works; explicit SMP_JAVA_PORT overrides it. Leave the address unset if it should not yet be shared with Discord members.
5. In Discord, make the application channel private: deny View Channel for @everyone and allow only reviewers and the bot. Give the bot View Channel, Send Messages, Embed Links, and Read Message History. Set SMP_BOT_STAFF_ROLE_ID to your reviewer role, or leave empty to require Manage Server.
6. Keep the bot and applications.commands scopes on the Discord installation. Enable Server Members Intent in the Developer Portal if SMP_NOTIFY_APPLICANTS=true. Disable that env option if you do not want even neutral automatic DM notifications.
7. Run npm test, then npm start. Commands are registered only in the configured Discord guild; unrelated guild commands belonging to the app are preserved.

## Application decisions and whitelist safety

The existing website contract is GET /api/smp-applications (all records), GET with an id, and PUT with id/status/optional denyReason. The bot uses the existing bearer key and no new API route. The site currently tries a best-effort Java whitelist command through its historical Pterodactyl Client API helper. It returns the application record without indicating if the command succeeded.

**Acceptance is deliberately paused by default.** Verify that the website is configured for the correct new network whitelist target and that staff verify the applicant's identity. Then set SMP_ENABLE_JAVA_ACCEPTANCE=true and restart to enable Java acceptance. Both new and discoverable existing pending cards get updated. A Java acceptance records the decision, not proof of access; confirm whitelist/access separately. Denials continue to work.

Bedrock acceptance from the bot is blocked because the old website helper can't safely distinguish Floodgate identities. A Bedrock gamertag could be mistaken for a Java username. Do not simply remove this check or call the legacy website acceptance path with a Bedrock gamertag. Before enabling Bedrock acceptance, update the site's API and whitelist integration for the current network, and use a verified Floodgate identity rather than reconstructing one from a form entry. Until then, coordinate manually with staff; the bot does not execute whitelist commands itself.

The bot no longer promises automatic whitelisting. The application form contains a self-reported Discord username, not a verified Discord user ID. When enabled, a DM is a neutral notification to an exact matching non-bot member only; it never includes a review outcome, denial reason, age, or private access credentials. It is best-effort and not proof of the applicant's identity.

## Reliability and deployment

- One poll at a time, default 20 seconds between completed polls. HTTPS only, credential-safe redirects, a bounded API timeout, and response validation.
- The website remains authoritative. The bot rechecks status before mutating and serializes same-application decisions in this process. The old website API has no atomic conditional update, so simultaneous website/bot reviewers can still race. Run one bot instance and avoid reviewing the same application through two interfaces at once. A timed-out write is not automatically retried.
- Review-card IDs and statuses are saved atomically, with legacy state migration. Pending cards are reconciled on restart and after website decisions. The 100 most recent review messages are used to recover interrupted posts and legacy IDs; older undiscoverable legacy cards are not reposted, and manually deleted cards are not automatically rebuilt. Only known cards are redacted when their website record is deleted.
- Review data is private; the bot stores only application IDs, message IDs and status, not applicant answers. Staff remain responsible for configuring role permissions, removing obsolete old cards, and the data retention policy.
- Status is a direct Minecraft Java server-list ping of the configured Velocity proxy, with a 4.5s timeout and 15s shared cache. It measures reachability from the bot host, not every backend or the separate Bedrock transport. Guild and Foreman commands are guides, not live player/project data. Seven Crowns remains on hold.
- Keep credentials in .env; never share them in Discord, GitHub, or logs.

## Testing

Run npm ci and npm test. Tests use simulated website and Discord objects plus a local fake Minecraft TCP server; no Discord token, live site mutation, or live Minecraft connection is needed.

After deploying, check:
- Slash commands in your guild. Confirm /connect uses the correct public address.
- /status from your actual bot host; test it when Velocity is running and stopped.
- /applications as staff and as a regular member, including outside the private channel.
- A disposable pending test application: review, deny with a reason, restart and confirm no duplicate card.
- Once the whitelist target is verified, enable Java acceptance and test a verified Java applicant. Do not expose Bedrock acceptance through the old website endpoint.
