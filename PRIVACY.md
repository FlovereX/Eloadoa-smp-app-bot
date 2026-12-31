# Eloadoa Network Bot: Privacy Policy

**Effective date:** December 30, 2026

This policy describes how the Eloadoa Network team, with FlovereX as technical maintainer, handles information through the Eloadoa Network Discord application (also known as the Eloadoa SMP Application Bot), its application-review integration, and its optional Minecraft bridge. It covers the bot, not all data processed by Discord, Minecraft, or other Eloadoa services.

## 1. Information we process

| Category | Information and purpose |
| --- | --- |
| Discord interactions | Discord account ID, username, server and channel IDs, relevant permissions or reviewer role membership, command and button/modal input, and bot-authored review and privacy request message identifiers. These are used to respond to requests, determine access to staff features and maintain review/status messages. |
| SMP applications | Information entered on the Eloadoa application website: Minecraft username and edition, self-reported Discord username, claimed Discord account ID (when you redeem a website code), age, how the applicant heard about the server, reasons for joining, experience, additional notes, application ID, submission time, status, staff notes, information requests and applicant replies, staff decision or denial reason, and reapplication deadline. These support the staff review process. |
| Account linking (optional) | Discord user ID, authenticated Minecraft UUID and in-game name, link timestamp, and temporary one-time codes, rate-limit and verification information. These allow a user to establish, view or remove their Discord-to-Minecraft account association. |
| Server and community information | Minecraft server reachability, reported player counts, aggregate Foreman project progress, guild names/tags, guild XP, guild level and member counts, and milestone records used for status cards and announcements. Guild member lists and player inventories are not exported by the bridge. |
| Maintenance waiting (optional) | Last-confirmed UUIDs from the SMP whitelist, snapshot timestamp and a temporary eligibility check for a connected player. Used only to identify returning players who may wait during an outage; no automatic access is granted. |
| Community relay and feedback (optional) | Minecraft username, public chat message, Discord display name, linked UUID and Discord account ID used temporarily to route chat, public death/advancement summaries, bug-report text, message reference and staff status, and narrow staff operational summaries. Used to share public community events and manage feedback. |
| Privacy requests | Requester Discord ID, requested action (access, correction or deletion), request reference and timestamp. The bot posts a private card for authorized staff; no free-text personal data is requested. |
| Staff access management (optional) | Staff Discord ID, exact Minecraft UUID and edition, action, optional application reference, request ID, timestamps and outcomes. Used to audit confirmed manual whitelist requests. |
| Operations and security | Limited technical logs, status message identifiers, timestamps, error information, and connection information necessary to operate and protect the bot and its integrations. |

If community feeds are enabled, explicit /dchat and /mcchat messages are shared with the configured server-chat channel or eligible in-game viewers. When ordinary Discord message mirroring is separately enabled, text posted in that one configured channel may also be relayed to the SMP; other channel messages are not used for the relay. When ordinary Minecraft mirroring is separately enabled, normal public SMP chat with unrestricted recipients is relayed to the designated Discord channel. The bot and bridge do not read private commands, guild/whisper/staff messages, recipient-restricted chat or raw console logs for this feature. For Discord-to-Minecraft delivery, the bridge temporarily checks current whitelist membership, profile ban, chat permissions and EssentialsX mute state, and the bot confirms current Discord membership, timeout and channel permissions. The displayed Discord name and Minecraft username identify the source. Public death and announced vanilla advancements use a player name and a limited event summary. Bug reports and staff alerts go only to configured staff-only channels. Do not include secrets, personal information or private coordinates in messages or reports.

The bot does not request Discord or Minecraft passwords, payment information, or identity documents. Do not include sensitive personal information in free-text application answers or support requests. It does not collect ordinary Discord chat as a general-purpose message archive. It may retrieve paginated message history from the configured private review channel to locate and recover its own application cards, including older cards after an update. Recovery retains only matching application and message identifiers, not a separate archive of message contents.

## 2. How information is used

We process information to provide the services requested by members, administer SMP applications, display community and server information, verify account ownership when a user chooses to link, reconcile website and Discord review records, prevent abuse and diagnose problems.

The application website remains the authoritative source of application records. The bot retrieves these records over its authenticated website API and, when authorized staff make a decision, sends the application ID, status and optional denial reason back to the website. Detailed review information is posted to a configured staff-only Discord channel; permissions are managed by the operators. Applicants may redeem a private one-time website receipt with `/claimapplication`. The website stores a hashed code that expires after seven days and consumes it when the application is associated with the authenticated Discord user ID. `/application` shows the caller only their own claimed application summaries. If optional notifications are enabled, the bot sends best-effort status notices to the claimed Discord ID, not a typed username; notices may include the denial reason and reapplication deadline but omit private staff notes, application answers and credentials. New forms enter staff review only after being claimed. The website uses the claimed Discord ID to prevent duplicate pending applications and enforce denial cooldowns (default seven days). Staff may request additional information; applicants can use /applicationreply to submit a private response. Claiming establishes the Discord association, not Minecraft ownership.

The optional Minecraft bridge exchanges server aggregates and account-link verification information between the bot and the Eloadoa Paper backend on a restricted network. Linking is not automatic admission. Individual account links are used for the linking feature, not public leaderboards or advertising. If enabled, staff can request exact-UUID whitelist changes after independent identity verification. A confirmed new grant associated with an accepted claimed application may trigger a welcome DM. The optional cosmetic approval role may be assigned to claimed accepted applicants, including existing applications; it is not Minecraft access.

We do not sell, rent or license Discord API data, share it with advertisers or data brokers, or use Discord message content to train AI models.

## 3. Who can access information

- Authorized Eloadoa staff and technical operators access information needed to review applications, provide support, maintain the bot and protect the service.
- Discord processes bot interactions, messages and any private notifications under its own [Privacy Policy](https://discord.com/privacy).
- The Eloadoa application website and Minecraft backend process the information needed for the integrations described above. Hosting and infrastructure providers process data only as needed to provide those services.
- We may disclose information when required by applicable law. Discord API data is not shared with other third parties unless permitted by Discord's developer requirements and applicable law.

Application answers and individual account links are not included in public server status cards or public guild/project announcements. Where a guild chooses its own name/tag, that name/tag may appear in community statistics.

## 4. Storage and retention

The optional staff access audit stores the identifiers and event outcomes listed above in a restricted local JSON-lines file. Operators must include it in retention, correction and deletion procedures. The optional application-card access feature also displays the verified Minecraft link associated with an accepted applicant to authorized staff and stores application ID, claimed Discord ID, linked Minecraft UUID/name, edition, link timestamp and grant/reservation state in a restricted local file. This lets staff revoke the originally granted UUID after an account is unlinked or changed and recover uncertain requests. These records are retained until a grant is confirmed absent or staff reconcile the record; staff must include them in retention, correction and deletion procedures. Unlinking alone does not remove an access grant or its record. The bot's local persistent files store application IDs, review message IDs and statuses; they do not contain full application answers. The website retains the application record, and staff review messages may contain its displayed answers and decisions. The bot also stores linked Discord IDs, Minecraft UUIDs/names and link timestamps when account linking is enabled, plus operational status and milestone records.

Website application claim digests expire after seven days, and are cleared on successful redemption. The claimed Discord ID remains on the application until corrected or removed through the staff request process. One-time Minecraft account-link codes are held temporarily in memory and expire after ten minutes. Link records remain until unlinked or removed by an operator. Community chat transport queues are held temporarily in memory, expire after 30 seconds or delivery, and are not a separate persistent chat archive. Delivered messages and bug cards remain in Discord or in-game records under the community retention procedures; staff must include them in correction and deletion requests. A bug card records its current staff review status. Public feed names and summaries may be visible to members of the designated channels, and in-game chat relays may be visible to eligible players. Minecraft command logging and Discord retention are controlled by their respective services and operators.

Minecraft bridge snapshots become unavailable for display after two minutes without a fresh update. The optional private maintenance waiting cache retains only the latest signed whitelist UUID snapshot, separate from status display. It expires for eligibility after 24 hours; the file is overwritten by the next snapshot, or removed by operators. An expired file may remain on disk until then. The verification backend receives only a signed eligibility result for the connected player, not the whitelist. The real Minecraft whitelist remains authoritative. Operators must keep this file and backups private and include them in retention, correction and deletion procedures. The verification lobby can check whether the authenticated player's Minecraft UUID has an active account link; the response contains only the link status, not their Discord ID or application contents. These checks create no new persistent account records.

Application records, review cards, logs, backups and operational records are retained only as long as needed for the relevant review, support, security or operational purpose, or as legally required. There is not currently a fixed automatic deletion schedule for all application records or older staff review cards; operators handle their removal and retention management. We will promptly delete or correct Discord API data when required by the user, Discord or applicable law, and when retaining it is no longer necessary, subject to legally required retention.

## 5. Your choices, correction and deletion

If account linking is enabled, use `/linked` to view your association and `/unlink confirm:true` to remove the bot's active link record. Unlinking does not erase an application, remove unrelated Minecraft records or revoke Minecraft access.

To request access to, correction of, or deletion of information held by the bot or its application integration, **use /datarequest in the official Eloadoa SMP Discord community or contact Eloadoa staff privately**. Use /mydata for your active account-link information; this is not a complete application-data export. Staff process requests manually and remove the request card once it is handled. You can reach the community through the [official Eloadoa SMP page](https://floverex.dev/eloadoa-smp). If you cannot access the community, use the [bot repository](https://github.com/FlovereX/Eloadoa-smp-app-bot) to request a private support contact. Do not submit private information in public issues.

Tell staff which record or account the request concerns and what you want done. Staff may ask for limited information to verify your identity. Never send your password or a live one-time link code. Operators will review the request promptly and, where applicable, remove or correct associated website records, review cards, bot state and retained copies, subject to applicable legal requirements. Discord's own copies or records are managed according to its privacy policy; requests concerning Discord itself can be made directly to Discord.

Depending on your jurisdiction, you may also have rights to access, portability, restriction, objection, withdrawal of consent where relied upon, and complaint to your local data protection authority.

## 6. Security

The bot uses authenticated website requests over HTTPS, configured Discord permissions, expiring one-time link codes, and authenticated private-network bridge requests. Staff should restrict access to review channels, data files, backups and credentials. The bridge's private HTTP transport is authenticated, not independently encrypted; access must be restricted to trusted infrastructure or a protected tunnel. The bot stores local JSON state and operators are responsible for appropriate infrastructure protections, including encryption at rest.

No system can guarantee absolute security. If an incident affects personal information, we will investigate, remediate and give required notifications to Discord, affected users and relevant authorities in accordance with applicable requirements.

## 7. Age requirements

The bot is intended only for users who are at least 13 and meet Discord's minimum age requirement and any higher age required by applicable law. It is not intended to collect information from children below those ages. If you believe such information was submitted, contact staff privately so it can be addressed and removed as required.

## 8. Changes and contact

We may update this policy when the bot's data practices or legal requirements change. The effective date will be updated and material changes will be communicated through the official community where appropriate.

For privacy requests, concerns or security reports, use the private staff contact process in Section 5. See also the [Terms of Service](TERMS.md).
