## 2.15.0
- Minecraft chat lines sent close together now share one Discord message, about one a second. The bot takes up to 300 lines a minute instead of 60, in order. Bug reports and alerts have their own allowance, so busy chat cannot block them. Refused lines are counted in the log once a minute.
- During busy chat, a line counts as accepted before Discord confirms it. A single line in quiet chat is still confirmed first.
- Text from players, applicants and staff can no longer appear as a link that hides its address.
- Discord messages with line breaks or joined emoji (such as families) now reach the game as one plain line.
- Messages that cannot be relayed get a reaction: 🔗 not linked, ⏳ too fast, ⚠️ not allowed or longer than 240 characters. Needs the optional Add Reactions permission.
- Security updates for `undici` and `ws`.
- EloadoaBridge 0.9.0: chat has its own allowance of 240 lines a minute, and one player may send two mirrored lines a second. Works with older bots, and the new bot works with bridge 0.8.x; **update both** for the full chat capacity. No configuration changes.

## 2.14.1
- EloadoaBridge 0.8.1 improves Discord-to-Minecraft latency: one-second polling and signed FIFO batches of up to four messages.
- Fresh Discord membership/channel permissions are checked concurrently with a single channel fetch per batch; online accounts skip offline LuckPerms lookups and offline checks run concurrently.
- Existing chat privacy, moderation, per-sender rate limits and queue expiry remain enforced. Older bridges remain supported by the new bot; update the bot first, then the SMP JAR. No configuration changes.

## 2.14.0
- EloadoaBridge 0.8.0 adds opt-in automatic public SMP chat, with complete-audience, visibility, cancellation and plain-text checks.
- Verified linked Discord users may chat while offline if currently whitelisted, previously joined, not profile-banned, unmuted and permitted by LuckPerms; current Discord membership, timeout and channel permissions are checked before delivery.
- Versioned signed chat response retains old bridge compatibility; Discord name plus linked Minecraft name, short-lived queue, separate polling worker and no relay loops. Existing explicit commands remain available.

## 2.13.0
- EloadoaBridge 0.7.0 and bot add opt-in signed SMP event feeds, explicit two-way network chat, public vanilla death and non-recipe advancement summaries, and private beta bug reports with staff acknowledge/resolve buttons.
- Add dedicated live Foreman progress board and route project milestones separately from guild updates.
- Add trusted console-only auction, staff alert and lifecycle summary adapters, plus automatic startup and narrow bridge warning summaries. Automatic AuctionHouse and GrimAC event adapters require the installed plugin versions; no raw console relay.
- Exact SMP source IP and HMAC, signed short responses, ephemeral bounded chat queue, no new port or secret; actual Minecraft whitelist, permissions and EssentialsX mute checks remain enforced.
- Update the privacy policy and documentation; maintenance, application, access, verification and waiting workflows remain compatible.

## 2.12.0
- Reconcile a single temporary maintenance notice in place across shutdown, cancellation, maintenance and reopening; remove it about two minutes after confirmed reopening or cancellation.
- Persist the notice identity and delivery reservation across restarts, recover ambiguous sends, and avoid stale relative countdowns.
- Add administrator-only /maintenancecleanup with preview and explicit confirmation for exact legacy notices in the configured announcements channel. Other announcements and messages remain untouched.
- Bot-only update; all existing Minecraft plugins, status board and admission behavior remain compatible.

## 2.11.0
- Add private, expiring last-confirmed SMP whitelist cache, including manually whitelisted players, for maintenance waiting only.
- EloadoaBridge 0.6.0 sends UUID-only signed snapshots from SMP and relays a correlated eligibility query from the verification backend using its existing distinct source IP and secret. Signed single-result response; no access mutation.
- Requires Velocity Core 0.1.5 for fresh arrivals; existing verification, application reviews, status, and displaced-player waiting remain compatible.

## 2.10.0
- Add signed, read-only SMP maintenance state to the existing status board, /status, and bot presence.
- Announce scheduled shutdown, maintenance, and reopening in the configured announcements channel; persist transitions to avoid duplicate notices.
- EloadoaBridge 0.5.0 reads optional EloadoaCore 0.1.3+ maintenance state. No remote shutdown control, new port, new secret, or whitelist changes.
- Old snapshots remain compatible. Stale data is identified as last known, not proof of offline status.

## 2.9.0
- Show live proxy player counts in the bot's Discord Watching presence by default, with explicit unreachable, unavailable, and unconfigured states.
- Use the existing shared status probe and refresh interval; configurable opt-out, no extra intents or channels.
- Unify /status and the persistent status board, retaining existing board ownership marker, public join addresses, and separate backend/Bedrock uncertainty.
- Bot-only upgrade; application, verification, and whitelist workflows are unchanged.

## 2.8.0
- Persist account-based reapplication cooldowns in the website database; new drafts enter review after a successful Discord claim.
- Add private staff notes, information requests and applicant replies, denial reason/deadline displays, and individual review-card refresh.
- Preserve previously posted review cards and manual verified whitelist workflows. Deploy the matching website update first.
 
## 2.7.1
- Automatically reconcile all known review cards in place on startup; recover unresolved historical cards through bounded, paginated private-channel history.
- Persist posting reservations, use stable enforced nonces, and retain deleted/redacted tombstones to reduce duplicate posts and recover interrupted sends.
- Isolate individual card failures, hash rendered payloads, and add private staff /applicationsync to queue a forced refresh.
- Bot-only update; review decisions, links, access grants and EloadoaBridge 0.4.0 remain unchanged.

## 2.7.0
- Grant Access, Refresh Status and Revoke Access on accepted application review cards, using exact verified account links.
- Actor-bound one-time confirmations, fresh website/link validation, and persistent original grant records for safe revocation after unlink/relink.
- Existing EloadoaBridge 0.4.0 remains compatible. No new ports, secrets or automatic grants.

## 2.6.0
- Optional staff-confirmed UUID-only whitelist add/remove/check on Eloadoa Paper, with signed requests and responses, expiry, one-time delivery and audit.
- Optional cosmetic approval role for claimed accepted applications; branded review and confirmed-grant welcome DMs.
- EloadoaBridge 0.4.0; access disabled by default. No automatic whitelist or RCON.

## 2.5.0

- Claim website applications with a private, single-use receipt and check status in Discord.
- Review Java and Bedrock applications via a review-only API; never grant whitelist access.
- Synchronize claimed account labels and decision cards. Optional DMs use claimed Discord IDs only.

## 2.4.0

- Add the verification-only Paper menu, live signed link-status checks, and ordinary Velocity transfer requests.
- Protect inventory clicks and drags; display unknown application/review state without inferring decisions from names.
- No automatic access grants, no new persistent personal data.

## 2.3.0

- Add a verification-only private bridge route, isolated with its own IP and HMAC secret.
- Add a Paper verification mode that links identities without transmitting SMP snapshots.
- Keep automatic access grants paused.

# Changelog

## 2.8.0
- Add persisted account-based website reapplication cooldown, claimed-only new submissions and duplicate pending claim protection.
- Add private staff notes, information requests/responses, denial reason and deadline displays, and per-card refresh.
- Preserve existing review and whitelist workflows.

## 2.2.0
- Add private /terms, /privacy, /support, /mydata and /datarequest commands.
- Route minimal confirmed privacy requests to the existing restricted staff review channel.
- Validate reviewer permissions and bot-owned request cards before allowing staff to remove a handled request.
- Keep automatic admission and application data export disabled; no new credentials or Minecraft plugin changes.

## 2.1.0
- Separate automatic Discord status board: one persisted editable message, Java proxy ping, optional private query address and backend data.
- Optional EloadoaBridge 0.1.0 (Paper/Java 21) for signed private snapshots, live Foreman progress and guild XP rankings.
- Optional phase unlock and guild milestone announcements with persistent baselines.
- One-time private Discord/Minecraft UUID account linking and unlinking; never modifies the whitelist.
- Verified automatic admission remains a planned second stage. Legacy acceptance is blocked when the bridge is enabled.
- 28 Node tests and JVM protocol tests.

## 2.0.0
- Rebranded the original application reviewer as an Eloadoa Network companion.
- Added seven guild-scoped slash commands for connection help, Java proxy status, applications, guilds, and community project guidance.
- Added staff-only channel validation, bot-origin review checks, existing decision preflight, and safe handling of uncertain website mutations.
- Reconcile application cards against the website, recover recent interrupted posts, migrate legacy restart state, and save atomically.
- Default to paused Java acceptance until the website whitelist target is verified. Block Bedrock acceptance via the old Java-only endpoint.
- Replace unverified acceptance/denial DMs with a neutral optional notice. Preserve website application responses and existing API key.
- Added Node.js test suite with a local Minecraft status server.
