# Academic Command Center

A responsive, local-first academic planner. Open the deployed link or serve public/ with any static server. No API token or student account details are included.

## Run
npm run build — syntax validation
npm test — deterministic estimate, scheduling and calendar adapter tests

## Working features
- Assignment creation/edits/deletion, completion, search/filter, source labels.
- Category-specific estimate calibration from feedback and optional actual effort; bounded smoothing.
- Deadline-first seven-day planning with capacity and late/unscheduled warnings.
- Canvas/Schoology calendar file imports and Google Calendar-compatible ICS export and optional confirmed app-created-calendar export.
- Browser-local persistence; fictional seed data, clear/export controls.
- Responsive design and transparent connection status.

The planner uses recurring weekday/weekend windows, the current local time, manually entered commitments, and a configurable study block size. Calendar exports use exact displayed start/end times. It does not yet read external calendar conflicts. Metadata imports skip existing IDs. iCalendar imports update unchanged source fields and respect recognized timezones, while preserving user edits. Demo data never leaves the browser. Optional signed-in private cloud workspaces can be loaded/saved explicitly.

Vision: docs/VISION.md. Provider implementation and production security plan: docs/INTEGRATIONS.md.

## Optional Google identity setup
Google sign-in is implemented as a credential-gated OIDC server route, disabled unless GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET and APP_ORIGIN are configured in Vercel. Register APP_ORIGIN/api/auth-callback with the Google OAuth client. Use separate verified deployment origin and HTTPS. State/nonce, PKCE, signature/audience/issuer/expiry verification and signed secure HttpOnly session are implemented. Google tokens are not persisted. Each signed-in account now has a separate browser cache and a server-authorized private cloud workspace; browser caches are not encrypted protection against someone with local OS/browser access. No live login tested.

## Optional Google Calendar connection

Register a second authorized redirect URI: APP_ORIGIN/api/calendar-callback. After Google sign-in, connect Calendar separately in Connections. The consent asks only for the app-created-calendar scope plus OIDC identity; a short-lived encrypted access token is kept in a Secure HttpOnly cookie, never a client-visible value or persistent refresh token. You may reconnect when it expires. The export screen previews the exact titles, dates, times and time zone, and requires explicit confirmation. First use creates a dedicated "Academic Command Center · Study Plan" calendar; it never writes into unrelated calendars. Repeat exports of identical block identities skip duplicates; changed blocks may be added separately. No free/busy checks or updates/deletion of prior events yet. Calendar choice metadata is encrypted in this browser for 30 days; if the cookie is gone, check the existing calendar before approving creation again. Disconnect clears local access only; revoke access via Google account settings if desired. Lost responses can leave partial events or calendar creation; inspect the actual calendar first. No live Google requests were made by the development tests.
## Private cloud workspace (optional)

The production project is linked to a dedicated private Vercel Blob store. The server adapter prefers linked BLOB_STORE_ID and explicitly requests a short-lived Vercel OIDC token for each Blob operation; if that credential is unavailable, it fails closed rather than falling back to a retained static token. BLOB_READ_WRITE_TOKEN is supported only for a legacy deployment without a store ID. Keep legacy credentials until the freshly deployed OIDC path has passed signed-in read/write verification; old deployments can depend on them. No token belongs in client code, source control, or a user input field. The signed-in Google subject determines a stable, opaque account key; the API independently binds every request to the current session. Snapshots are bounded JSON and use a private path per account, uncached reads and conditional ETag writes to reject concurrent overwrites. No account data uploads automatically: load cloud and save cloud are explicit buttons. Guest data never uploads or automatically merges. Copy guest tasks explicitly if desired; cloud conflict resolution is previewed and explicit, with backup export available. Keep the store on Hobby/free quota. The client keeps per-account browser caches for convenience; signing out restores guest display, but browser storage is not encrypted or protection from local device access. Use separate browser profiles for shared devices.

Calendar API enabled and production OAuth credentials configured by the owner/coordinator, but actual signed-in provider experience and storage round-trip still await a real sign-in. Smoke checklist using fictional data:
1. Guest demo remains local; signed-in A starts with an account-specific workspace.
2. A enters a fictional assignment, loads cloud, explicitly saves, then reloads or uses a new device and loads cloud.
3. B signs in on another browser profile; B cannot obtain A's cloud state. Sign-out clears account display and restores guest state.
4. Two A devices load the same revision, edit, save first then second; second gets conflict. Export local backup before explicit use-cloud or merge-local-only choice.
5. Check guest migration is explicit, with matching identities preserved.
6. Connect Calendar separately; inspect and confirm a fictional study block, then check only the dedicated study calendar.

## School metadata import

Use Connections to preview CSV/TSV titles, course and due dates; optional minutes, priority and external_id. Preview marks invalid rows and duplicates; apply only ready rows explicitly. AP Classroom metadata only, not assessment content. No school credentials, scraping or account connection. Canvas/Schoology calendar imports accept explicit source selection, valid civil dates or recognized timezone-aware date-times; all-day dates stay date-only. Same UID re-import updates unchanged source fields only, preserves edited title/date and user settings. Unknown custom timezone definitions are skipped. School records remain local until you explicitly save your account workspace.
## Planner settings

Default weekdays 4 PM–9 PM; weekends 10 AM–4 PM; adjustable daily capacity (including zero) and focus-block length (25/45/60 minutes). Add dated commitments to exclude their time windows. Today clips past time. The planner forecasts deadline misses separately from future carryover, warns about unscheduled work, and exports exactly the displayed blocks. Settings and commitments are part of the account snapshot when explicitly saved to cloud. Direct Google Calendar export accepts at most 49 blocks in a confirmed preview; use the .ics export for larger plans. External Google Calendar free/busy is not yet implemented.
## Exact assignment deadline times
Assignments may specify a local time (HH:mm, optional seconds). Blank is a date-only deadline ending at midnight after the selected day. The planner sorts by exact cutoff, flags any block ending after the cutoff (including blocks that cross it), and counts the late portion rounded up to minutes. Upcoming 48-hour and overdue indicators now use actual cutoff instants. CSV/TSV supports an optional `due_time` column. Calendar imports preserve timed event seconds and source timezone/UTC instant for cross-device local display; floating times remain local and all-day dates remain date-only. Re-importing an unchanged source cutoff updates it, while a user-edited cutoff is retained. Explicitly changing an imported deadline in the editor makes it a local deadline; otherwise its absolute instant is retained. Unknown custom VTIMEZONE rules are skipped. DST repeated/gap local times use RFC 5545 interpretation (first occurrence / pre-gap offset).
Custom availability: override an individual weekday or date, add up to four non-overlapping study windows, or mark a date unavailable. Date-specific overrides beat recurring weekdays; Restore default removes the override. Saved in the private workspace, with backwards-compatible settings.

Calendar commitments: export an .ics file from Google Calendar, Outlook or Apple Calendar; import busy time intervals through Planner → Existing commitments. Set all-day behavior explicitly. Only date/time intervals for the next 14 days are retained; skipped recurring, unsupported, free and cancelled events are reported. Review and add; imported busy time blocks are local until explicitly synced. No new OAuth scope is required.
