# Changelog

## 2.0.0
- Rebranded the original application reviewer as an Eloadoa Network companion.
- Added seven guild-scoped slash commands for connection help, Java proxy status, applications, guilds, and community project guidance.
- Added staff-only channel validation, bot-origin review checks, existing decision preflight, and safe handling of uncertain website mutations.
- Reconcile application cards against the website, recover recent interrupted posts, migrate legacy restart state, and save atomically.
- Default to paused Java acceptance until the website whitelist target is verified. Block Bedrock acceptance via the old Java-only endpoint.
- Replace unverified acceptance/denial DMs with a neutral optional notice. Preserve website application responses and existing API key.
- Added Node.js test suite with a local Minecraft status server.
