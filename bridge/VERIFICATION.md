# Verification-only backend

Phase 1 verifies account ownership but does not approve any application or add a whitelist entry. The application website's old name-based whitelist integration must be removed before automated admission is built.

## Prerequisites

- A separate Paper 1.21.11 server, never an existing survival world.
- Velocity authenticates Java players in online mode. Bedrock players authenticate via Geyser/Floodgate on the proxy.
- Use modern forwarding and protect **all** Paper backend ports from direct player access. The forwarding secret must be kept private and be the same as on Velocity. Do not trust usernames from an offline or publicly exposed backend.
- Set the verification server to Adventure mode, force the game mode, disable PvP and use Peaceful difficulty. No gameplay plugins or operator privileges are needed. Use an isolated, disposable world. Keep the SMP whitelist enabled.
- No public UDP allocation or Geyser instance on this backend.

## Bot configuration

Keep the current SMP bridge settings unchanged. Add:
```dotenv
SMP_VERIFY_BRIDGE_ENABLED=true
SMP_VERIFY_BRIDGE_ALLOWED_IP=<verification Paper private IPv4>
SMP_VERIFY_BRIDGE_SECRET=<new random 32-byte secret encoded as 64 hexadecimal characters>
```
The existing SMP source and verification server must have different private IPs and signing keys. Bot HTTP stays private, and the verification server is allowed to connect only to the bot's configured bridge port. Never place secrets in the repository or Discord.

## Paper configuration

Install EloadoaBridge 0.2.0 on verification Paper. Allow the plugin to generate its config, stop the server, and set:
```yaml
enabled: true
mode: verification
endpoint: "http://<bot private IPv4>:9191"
secret: "<new verification secret>"
interval-seconds: 30
foreman: false
guilds: false
linking: true
```
The verification backend only accepts link code input and transmits signed requests to /bridge/v1/verify-link. It cannot publish SMP status or run console/whitelist commands. The original SMP bridge 0.1.0 remains compatible.

## Velocity

Register `verify` with the verification server's private address. Check the current server names and routing before editing the `try` list. If existing approved players enter the backend named `eloadoa`, an example routing list is `try = ["eloadoa", "verify"]`. Test with an approved account and an unapproved account; fallback behavior depends on the actual backend kick/connection event. Also verify direct backend connections fail. Do not route to other unprotected worlds.

## Acceptance test

1. An unapproved Java player logs in to the network and lands in verification, not survival.
2. In Discord, run /link. In Minecraft, run /discordlink with the returned private one-use code.
3. Run /linked in Discord. Confirm the in-game username and UUID match the authenticated player. Keep link codes private and do not share console logs containing them.
4. Try connecting to survival as the unapproved player. Admission must remain denied.
5. Repeat with a Bedrock player and check the Floodgate identity. Account linking does not by itself identify edition or authorize admission.
6. Confirm Foreman, guilds and status still reflect SMP rather than verification.
7. Approved players can still join survival as before.

Next phase: bind verified Discord identity to a specific website application, record a staff decision and safely grant the verified UUID with auditable confirmation. Keep SMP_ENABLE_JAVA_ACCEPTANCE=false. No automatic access grant is included in phase 1.

## Verification lobby menu

Update the Discord bot to 2.4.0 and replace the verification server's bridge jar with EloadoaBridge 0.3.0. Keep the same config, IP and secret. Do not install a second copy of the bridge or update the SMP plugin just for the menu.

- /verify or /verification opens a protected 45-slot menu, with auto-open on join by default. Set verification-menu-open-on-join: false to disable automatic opening.
- The player head shows confirmed steps, and the link status comes from the signed verification-only status route. No Discord ID or application details are returned to Minecraft.
- Application and rules tiles send clickable links. Staff approval and application status are explicitly not synchronized yet. No status is guessed from usernames.
- After linking, the player can try a normal transfer to the registered Velocity backend named eloadoa. The survival server whitelist is still decisive; a successful link is not an approval. If existing Velocity BungeeCord plugin messaging is disabled, use /server eloadoa instead; do not enable broader message channels solely for this menu.

Test as a linked whitelisted player and a linked unwhitelisted player, with both Java and Bedrock where available. Check that shift-click, drag, hotbar swaps and double-click cannot remove menu items; refreshing goes unavailable when the bot is offline. A failed transfer must not grant survival access.
