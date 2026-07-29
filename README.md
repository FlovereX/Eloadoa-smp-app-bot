# Eloadoa SMP Discord Bot

Posts new Eloadoa SMP applications (submitted on the website) into a Discord
channel with **Accept** / **Deny** buttons, updates the application on the
website when a button is clicked, and tries to DM the applicant with the
result.

This is a standalone Node.js project — it is **not** part of the Next.js app
and runs as its own long-lived process (your PC, a small VPS, etc. — anywhere
with outbound internet access). It never needs an inbound/public port.

## How it works

1. Every 20s, it polls `GET /api/smp-applications?status=pending` on the
   website using a shared secret (`SMP_BOT_API_KEY`).
2. Any application it hasn't posted yet is sent to your configured channel as
   an embed with Accept/Deny buttons. Posted IDs are tracked in
   `data/posted-applications.json` so restarts don't repost them.
3. When a staff member clicks Accept/Deny, the bot:
   - Checks they have the configured staff role (or "Manage Server" perm if
     no role is set)
   - Calls `PUT /api/smp-applications` to update the status on the website
   - Looks up the applicant by their Discord username in the configured
     server and tries to send them a DM with the result (best-effort — if
     they aren't found or have DMs disabled, this is reported back to the
     staff member instead of failing silently)
   - Edits the original message to show the decision and disables the
     buttons

## Setup

1. **Create the bot** at the [Discord Developer Portal](https://discord.com/developers/applications):
   - New Application → Bot tab → Reset/copy the token
   - Under "Privileged Gateway Intents", enable **Server Members Intent**
     (required to look up applicants by username for DMs)
2. **Invite it to your server** (OAuth2 → URL Generator):
   - Scopes: `bot`
   - Permissions: `Send Messages`, `Embed Links`, `Read Message History`
3. **Copy `.env.example` to `.env`** and fill in:
   - `DISCORD_BOT_TOKEN` — from step 1
   - `SMP_BOT_GUILD_ID` — your Discord server ID
   - `SMP_BOT_CHANNEL_ID` — the channel where applications should be posted
   - `SMP_BOT_STAFF_ROLE_ID` — (optional) role ID allowed to click
     Accept/Deny; leave blank to allow anyone with "Manage Server"
   - `SMP_SERVER_IP` — the server address sent to applicants in their
     acceptance DM, letting them know they've already been whitelisted
   - `SMP_SITE_BASE_URL` — defaults to `https://floverex.dev`
   - `SMP_BOT_API_KEY` — must exactly match `SMP_BOT_API_KEY` in the
     website's `.env.local` (and in Vercel's env vars for production)
4. **Install & run:**
   ```bash
   npm install
   npm start
   ```

## Notes

- DMing applicants is best-effort: it depends on the applicant's Discord
  username (as they typed it on the form) matching a member of the
  configured server, and on them allowing DMs from server members.
- Deleting applications is intentionally **not** supported here — only
  Accept/Deny, matching the least-privilege design of the website's reviewer
  portal.
