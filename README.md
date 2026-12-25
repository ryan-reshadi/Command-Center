# Academic Command Center

A responsive, local-first academic planner. Open the deployed link or serve public/ with any static server. No API token or student account details are included.

## Run
npm run build — syntax validation
npm test — deterministic estimate, scheduling and calendar adapter tests

## Working features
- Assignment creation/edits/deletion, completion, search/filter, source labels.
- Category-specific estimate calibration from feedback and optional actual effort; bounded smoothing.
- Deadline-first seven-day planning with capacity and late/unscheduled warnings.
- Canvas/Schoology calendar file imports and Google Calendar-compatible ICS export.
- Browser-local persistence; fictional seed data, clear/export controls.
- Responsive design and transparent connection status.

The planner schedules from 16:00 local time in the exported file. It does not yet check calendar conflicts. Imports skip existing IDs to preserve user edits. Imported dates use the date encoded in DTSTART, not a full timezone-aware LMS sync. Demo data never leaves the browser. No cross-device account storage exists yet.

Vision: docs/VISION.md. Provider implementation and production security plan: docs/INTEGRATIONS.md.

## Optional Google identity setup
Google sign-in is implemented as a credential-gated OIDC server route, disabled unless GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET and APP_ORIGIN are configured in Vercel. Register APP_ORIGIN/api/auth-callback with the Google OAuth client. Use separate verified deployment origin and HTTPS. State/nonce, PKCE, signature/audience/issuer/expiry verification and signed secure HttpOnly session are implemented. Google tokens are not persisted. Identity does not make local workspace data private between accounts on the same browser; separate cloud storage and access control are still needed. No live login tested.
