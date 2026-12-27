# API and Data Impact Reporting

For every completed code change, include an **API & data impact** section in the final response, even when the impact is none. Keep it factual and concise.

Report:

- **Scope:** whether backend code, API contracts, database schemas or migrations, or stored files changed. This repository is frontend-only; do not claim backend code was inspected unless it actually was.
- **Endpoints:** every API call added, removed, or changed, including method, endpoint, trigger, read/write behavior, and payload changes. State "None" when no calls changed.
- **Stored data:** affected tables, collections, or fields; whether existing records change; and which user action triggers each write. If none, state: "No data mutation; existing rows unchanged."
- **Behavioral data changes:** any changed formats, coordinate systems, units, defaults, or clamping, even when the payload shape is unchanged.
- **Verification:** how impact was checked (tests, build, live request, backend logs, or database snapshot) and what remains unverified. Distinguish live behavior from mocked or stubbed responses.
- **Rollback:** any migration or irreversible write; otherwise state: "None required."

Treat `POST`, `PUT`, `PATCH`, `DELETE`, schema changes, migrations, and file writes as data-changing. Do not assume `GET` is side-effect-free; mention known audit, logging, or download side effects. Do not describe opening a page or deploying frontend code as changing backend data unless a write request actually occurred.

If a change requires editing backend code or an API contract outside this workspace, request explicit approval before doing so. When backend behavior was unavailable, say so rather than inferring it.