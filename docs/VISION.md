# Academic Command Center — product vision

A calm, realistic student planning workspace, designed to answer what matters today, how long it will take, and when to do it. Students own their data and are never penalized for inaccurate initial estimates.

## Feature brainstorm
- One inbox for manual assignments, exams, application milestones and supported LMS imports; original dates and source provenance.
- Course categories, priority, due dates, completion, editable effort, and overdue/upcoming views.
- Weekly workload forecast, deadline-aware schedule, daily capacity and explicit unscheduled work.
- Learn from completion feedback ("too little", "about right", "too much") and optional actual minutes; conservative category-level calibration.
- Google Calendar preview/export and eventually approved event creation with stable IDs, change review, and free/busy awareness.
- Google login; per-user cloud storage and consent management, permission checks and deletion/export.
- Canvas assignment API or calendar feed. Schoology/AP Classroom: investigate official integration paths; never scrape credentials or bypass restrictions.
- Accessibility: keyboard navigation, low distraction, responsive UI, plain language and honest connection status.
- Future agent: read user-approved task data, propose plans and summarize changes, require confirmation for calendar writes; no autonomous instructor messaging or assignment submission.

## Milestones
1. Local-first working MVP: assignments, CRUD, estimate feedback, planner, import/export, responsive demo.
2. Verified Google login, durable per-user datastore, Google Calendar OAuth and preview/confirmed apply.
3. Canvas OAuth institution consent and supported source adapters; test sync conflicts using synthetic fixtures.
4. Actual user feedback, better calibration, calendar reconciliation, reminders.
5. Agent planning only after API authorization, security and evals are proven.

## Guardrails
No real student data in demo or source control. Login, school integration, or cloud sync must not be represented as active until credential setup and live checks succeed. Local data belongs only to this browser, not a secure multi-user account. Use free tiers only; never request broad credentials.
