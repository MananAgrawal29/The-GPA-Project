# Decision Log --- The GPA Project

Record durable decisions here. New decisions should be appended with an
ID and date. Do not silently overwrite an earlier decision; mark it
superseded and explain why.

## D001 --- Product name

-   **Date:** 2026-10-18
-   **Decision:** The product is named **The GPA Project**.
-   **Reason:** The scope includes the broader college workflow, not
    only GPA calculation.

## D002 --- Timetable is configurable data

-   **Date:** 2026-10-18
-   **Decision:** The student manually enters recurring timetable slots
    once per semester; the timetable must not be hardcoded.
-   **Implication:** All timetable behavior is driven by persisted
    semester-specific records.

## D003 --- Semester history is preserved

-   **Date:** 2026-10-18
-   **Decision:** A new semester must not erase prior semester
    statistics or records.
-   **Implication:** Subjects and academic records are scoped to
    semester offerings; archived semesters remain readable.

## D004 --- Date-specific holidays

-   **Date:** 2026-10-18
-   **Decision:** The user can mark any date as a holiday with an
    optional reason.
-   **Implication:** Holiday is a calendar exception; it does not mutate
    the recurring timetable and does not count as absence.

## D005 --- Date-specific schedule overrides

-   **Date:** 2026-10-18
-   **Decision:** Support a one-day special schedule separately from the
    weekly timetable.
-   **Implication:** A special day can follow another weekday or use a
    custom set of classes without changing the recurring pattern.

## D006 --- Tasks are a first-class feature

-   **Date:** 2026-10-18
-   **Decision:** Task management is central, not an add-on.
-   **Implication:** Quick capture, Inbox, due dates, priorities,
    statuses, views, and optional subject/topic/semester links are core
    requirements.

## D007 --- Technical stack is inspected, not assumed

-   **Date:** 2026-10-18
-   **Decision:** Prior stack knowledge is a starting hypothesis only.
-   **Implication:** Mimo must inspect the current repository and
    preserve its existing working stack unless a documented, approved
    reason supports change.

## D008 --- GPA formula must be confirmed

-   **Date:** 2026-10-18
-   **Decision:** Do not assume the institution's grade scale or
    SGPA/CGPA formula.
-   **Implication:** GPA calculations are deferred until the user
    provides/approves the actual rules.

## D009 --- Approved architecture direction

-   **Date:** 2026-10-18
-   **Decision:** The owner has approved the following target architecture:
    -   Frontend: React + TypeScript + Vite.
    -   Backend: Node.js + Express + TypeScript.
    -   Database: PostgreSQL with Drizzle ORM.
    -   Authentication: Clerk.
    -   Workspace: pnpm monorepo, sharing types/validation where useful.
    -   Styling: Tailwind CSS.
    -   Deployment direction: hosted frontend and API with managed
        PostgreSQL, usable across devices.
    -   Audience: potentially multiple students, so the data model and
        authorization model are designed for multiple users from the
        beginning.
    -   Isolation: every academic and personal record is scoped to an
        authenticated user. Server-side authorization derives identity
        from a verified Clerk session, never from a client-supplied user
        ID, email, or other untrusted identifier.
-   **Status:** Approved direction only. This is not permission to
    scaffold the application, install dependencies, create provider
    accounts, or deploy. Exact provider choice, configuration, pricing,
    and cost verification remain future work.
-   **Relationship to earlier decisions:** Consistent with D007 because
    the repository was inspected first (P00) and confirmed to contain no
    application code, and the stack was then chosen explicitly by the
    owner rather than assumed. For authentication specifically, this
    record is the explicit decision that MAIN_PLAN.md section 9 asked
    for before adding Clerk; that planning-stage caution is now
    satisfied, not contradicted.
-   **Implication:** User ownership columns, per-user query scoping, and
    server-side authorization are architectural requirements from the
    first schema (P07 onward), not later hardening. Retrofitting them
    would be a data migration, so they must be designed in.

## D010 --- MIMO_DAILY_PROMPTS.md is canonical for prompt IDs

-   **Date:** 2026-10-18
-   **Decision:** `MIMO_DAILY_PROMPTS.md` is the single canonical source
    for the operational prompt sequence P00--P43 and for what each
    prompt is allowed to implement. `ROADMAP.md` describes the same
    sequence in phase form and must match it.
-   **Reason:** The first roadmap draft used different prompt IDs and
    scopes from P01 onward, which would have caused sessions to execute
    a different task than the reviewed prompt.
-   **Implication:** If the roadmap and the daily prompts ever disagree
    again, the daily prompts win and the roadmap must be corrected
    rather than reinterpreted. Roadmap acceptance criteria remain
    binding requirements even where the prompt text is terse.

## D011 --- Repository hygiene: duplicate pack and tooling state

-   **Date:** 2026-10-18
-   **Decision:** Two non-tracked locations are retained unchanged:
    -   `The_GPA_Project/` is a gitignored local backup containing eight
        byte-identical copies of the root planning documents. It is not
        a second source of truth and must not be edited as if it were.
    -   `.freebuff/` is untracked local tooling state containing only a
        `project-id` file. It is not application content.
-   **Reason:** Neither is harmful, and deleting files or changing
    ignore rules is outside the scope of a documentation-reconciliation
    task.
-   **Implication:** The root documents are the only tracked source of
    truth. The duplicate copy will drift if root documents change; that
    is accepted for now. Any future removal or ignore-rule change should
    be a deliberate, separately approved task.

## D012 --- Foundation layout is three packages, not four

-   **Date:** 2026-10-18
-   **Decision:** The workspace ships as `apps/web` (React + Vite +
    Tailwind), `apps/api` (Express, and from P07 the Drizzle schema at
    `apps/api/src/db`), and `packages/shared` (zod contracts, types,
    and pure helpers). P02 proposed a fourth package, `packages/db`;
    P03 reviewed and dropped it.
-   **Reason:** Only the API and its tests consume the schema, so a
    separate database package added a workspace boundary with no second
    consumer. It will be extracted if and when a worker, import script,
    or admin tool needs the same schema.
-   **Implication:** Server-only pure logic lives in
    `apps/api/src/domain`, not in a package, and stays free of Express
    and Drizzle imports so it can be unit-tested without a database.
    `packages/shared` carries no runtime dependency other than zod.

## D013 --- Toolchain versions are pinned per package

-   **Date:** 2026-10-18
-   **Decision:** Dependencies are declared with exact versions in each
    package manifest and resolved to a single committed
    `pnpm-lock.yaml`. The foundation is built on Node 24, TypeScript 7,
    React 19, Vite 8, Express 5, Tailwind 4, Vitest 5, and zod 4.
-   **Reason:** Exact pins plus one lockfile make installs reproducible
    and make a version bump a deliberate, reviewable change rather than
    an accident of install order.
-   **Implication:** Upgrading a major (for example Tailwind or Vite)
    is its own documented task with the checks re-run, not a side effect
    of adding a dependency.

## D014 --- Build scripts are approved explicitly, and `.env` is loaded by Node

-   **Date:** 2026-10-18
-   **Decision:** pnpm's default refusal to run dependency build scripts
    is kept, with `allowBuilds: { esbuild: true }` recorded in
    `pnpm-workspace.yaml` as the only exception. The API loads an
    optional repository-root `.env` with Node's built-in
    `process.loadEnvFile`, then validates every variable through one zod
    schema that fails fast at boot.
-   **Reason:** Blanket-approving dependency scripts weakens supply-chain
    safety, and only esbuild demonstrably needs one for the Vite/Vitest
    toolchain. Validation in a single module means a missing or
    malformed variable stops the process with a readable message instead
    of failing later in an unrelated code path.
-   **Implication:** Environment variables already present in the
    process win over `.env` values, so deployment configuration stays
    authoritative. Secrets are never logged: validation errors name the
    variable and the reason only. The frontend may only read `VITE_`
    prefixed values, which are public by construction.

## D015 --- Authentication is not implemented yet

-   **Date:** 2026-10-18
-   **Decision:** The foundation contains no Clerk code, no session
    handling, and no authenticated route. The health endpoint is public
    and returns no user data.
-   **Reason:** D009 approves Clerk as the direction, but wiring it is
    P04/P07 work. Shipping an unverified auth path, or a route that
    appears protected but is not, would be worse than shipping none.
-   **Implication:** Until auth lands, **no endpoint may read or write
    user data**, and no feature module may be exposed over the API. The
    first authenticated endpoint must arrive together with its
    two-user isolation test.

## D016 --- Environment variables have one owner and one validation boundary

-   **Date:** 2026-10-18
-   **Decision:** `apps/api/src/config/env.ts` is the only module in the
    repository that reads `process.env`. It validates every server
    variable at process boot and fails fast with a message that names the
    variable and the reason. Server configuration is documented once, in
    the repository-root `.env.example`.
-   **Ownership rules:**
    -   Server-only: `NODE_ENV`, `PORT`, `DATABASE_URL`,
        `CLERK_SECRET_KEY`. These never appear in browser code and never
        use the `VITE_` prefix.
    -   Browser: only `VITE_`-prefixed values, documented in
        `apps/web/.env.example`. Everything there ships in the client
        bundle, so it is public by construction.
    -   `packages/shared`: no environment access at all. It is imported
        by the browser, so reading `process.env` there would leak server
        configuration into the client bundle.
    -   Clerk keys are split by audience: the secret key stays
        server-side; the publishable key becomes a `VITE_` variable when
        auth is wired.
-   **Reason:** A single boundary makes it impossible to forget
    validation in a new module, and an explicit ownership rule makes a
    leaked secret a structural mistake rather than a judgement call.
-   **Implication:** Error messages name variables but never print
    values, so a mistyped secret cannot reach a log. Adding a variable
    means adding it to the schema and the example file in the same
    change.

## D017 --- A preset `PORT` is reported, never masked

-   **Date:** 2026-10-18
-   **Decision:** The API keeps strict `PORT` validation (integer,
    1-65535) and rejects `0`. When validation fails it prints the
    variable name, the reason, and a remediation hint, then exits 1.
-   **Cause established:** In this workspace, `PORT=0` is present in the
    parent process environment of the agent's shell, but it is **not**
    set in the Windows User or Machine environment (`User=` and
    `Machine=` are empty). A normal terminal therefore does not have it;
    the value is injected by the execution harness and inherited by
    child processes.
-   **Rejected alternatives:** forcing `PORT=3001` inside the `dev`
    script would mask a genuinely invalid environment value and diverge
    from the documented configuration path; treating `PORT=0` as an
    ephemeral port would let the API bind an unpredictable address,
    which no client or health check could rely on.
-   **Implication:** Local runs in this workspace start the API with
    `PORT=3001` set explicitly. This is documented in `README.md` and
    `.env.example` rather than papered over in code.

## D018 --- The quality gate is one command with five stages

-   **Date:** 2026-10-18
-   **Decision:** `pnpm check` runs `format:check` -> `lint` ->
    `typecheck` -> `test` -> `build`, cheapest and fastest first, and CI
    runs the same five steps individually so a failure names the stage.
    Tools: Prettier for formatting, ESLint 10 with `typescript-eslint`
    for linting, one flat config at the repository root.
-   **Non-type-aware linting is deliberate:** `pnpm typecheck` already
    runs the full TypeScript compiler across every package, so type-aware
    lint rules would duplicate that coverage and roughly double lint
    time. If a future bug class needs them, adding a second lint pass is
    a small, separate change.
-   **Prettier scope:** source, configs, and workflow YAML are formatted;
    generated output, the lockfile, dotenv templates (no Prettier parser),
    and the hand-wrapped planning documents are excluded. Reformatting the
    project pack would create churn without improving content.
-   **Lint convention:** `@typescript-eslint/no-unused-vars` ignores
    identifiers prefixed with `_`. TypeScript's own `noUnusedParameters`
    honours the same convention, so this aligns lint with the compiler
    rather than suppressing the rule.
-   **Implication:** No rule is disabled wholesale and no source path is
    excluded from linting. A check may only be trusted once it has been
    seen to fail; the formatting and lint stages were both observed
    failing on real findings before they passed.

## D019 --- TypeScript 7 ships no API, so typescript-eslint uses the TS 6 alias

-   **Date:** 2026-10-18
-   **Decision:** The workspace compiles with TypeScript 7 in every
    package, while the root installs two aliases: `typescript` resolves to
    `@typescript/typescript6` and `@typescript/native` resolves to
    `typescript@7.0.2`. `typescript-eslint` therefore consumes the TS 6
    API, and `tsc` remains the TypeScript 7 compiler.
-   **Reason:** With the real TypeScript 7 installed, `typescript-eslint`
    8.71.2 aborts with `typescript-eslint does not support TS 7.0`
    (its peer range is `>=4.8.4 <6.1.0`). TypeScript 7.0 is a native port
    that does not yet expose a programmatic API, and this side-by-side
    arrangement is the vendor-documented mitigation for tools that still
    need compiler APIs.
-   **Alternatives considered:** pinning the whole workspace to
    TypeScript 6 would remove the alias but forfeit the TypeScript 7
    compiler and contradict the pinned versions in D013; dropping linting
    would leave the P05 objective unmet while the tool works correctly
    through a supported path.
-   **Implication:** Two TypeScript packages exist, so a future reader
    must not assume `typescript` in `node_modules` is the compiler used to
    build. This override should be removed once a typescript-eslint release
    supports TypeScript 7.1's API.

## D020 --- Routing is URL-based, and unbuilt modules are labelled as such

-   **Date:** 2026-10-23
-   **Decision:** Navigation is real client-side routing. `react-router`
    8.5.0 is the only addition (exact pin, per D013), `BrowserRouter`
    wraps the app, and `apps/web/src/navigation.ts` is the single source
    of truth for both the navigation list and the module routes, so a
    link cannot point at a missing page. A module that is not built yet
    gets one shared placeholder page that states it is unbuilt, names
    the canonical milestone, and renders no data, no zero, and no
    control that would do nothing.
-   **Reason:** "Consistent navigation" needs real URLs: deep links,
    reload behaviour, the browser back button, and an active state that
    follows the address rather than local component state. A hand-rolled
    history shim would have to be replaced as soon as the first
    data-backed screen needs loaders or nested layouts, so it would cost
    a rewrite to save one small dependency.
-   **Alternatives considered:** A hash router (no server rewrite needed
    but ugly URLs and no SEO path); a `useState` view switcher (simplest,
    but no deep links, no back button, and no way to share a URL from the
    owner's own app); hand-rolling `pushState` navigation (a router with
    nobody maintaining it). Of these, only the custom option is rejected
    purely on maintenance grounds rather than capability.
-   **Navigation scope:** Today plus seven modules (Tasks, Timetable,
    Attendance, Academics, then Exams, GPA, History under a separate
    "Later phases" group). `Settings` is deliberately absent because no
    real setting exists yet, and calendar views are folded into Timetable
    until P16 shows they need their own route. This follows MAIN_PLAN
    section 5: do not ship every future module as a dead link, and label
    a module as planned when that is genuinely useful.
-   **Honesty rule:** a placeholder describes what will exist, when it
    arrives, and that nothing on the page reads, saves, or changes data.
    GPA carries the `Blocked` status because D008 forbids inventing
    grading rules; a placeholder must never show a fabricated percentage
    or treat missing data as zero.
-   **Implication:** Adding a module means adding one entry to
    `navigation.ts`; it appears in both navigation and routing with no
    second edit. Implementing a module replaces its entry in the router
    with a real page, and the placeholder test that asserts every
    module is labelled unbuilt is the reminder to remove that module
    from the planned list in the same change. Client-side routes also
    require the eventual host to rewrite unknown paths to `index.html`;
    that is a deployment concern recorded with P06, not a code defect.

## D021 --- Persistence is Drizzle on PostgreSQL, proven by a real database

-   **Date:** 2026-10-23
-   **Decision:** The data layer is PostgreSQL with Drizzle ORM, as
    approved in D009 and placed at `apps/api/src/db` by D012. The schema
    is `apps/api/src/db/schema.ts`; migrations are generated by
    `drizzle-kit` into `apps/api/drizzle` and committed; they are applied
    by `pnpm --filter @gpa/api db:migrate`, which reads `DATABASE_URL`
    through `config/env.ts` and uses Drizzle's migrator. Runtime driver:
    `pg` (node-postgres). Integration tests run the same committed SQL
    against PGlite, PostgreSQL 18 compiled to WebAssembly, in memory.
-   **Reason:** A schema whose migration has never executed is a guess.
    No PostgreSQL server is installed in this workspace and none was
    provisioned, so the alternatives were to ship an unverified
    migration, to skip database tests, or to test against the real
    engine in-process. PGlite is that real engine: `CHECK` constraints,
    the enum, the partial unique index, transactions, and `FOR UPDATE`
    behave as they do on a server, and each test run creates and
    discards its own database, so no shared or production data can be
    touched.
-   **Rejected alternatives:** `pg-mem` and similar projects emulate SQL
    in JavaScript, which would not prove that PostgreSQL accepts the
    migration. A required `TEST_DATABASE_URL` would make the suite fail
    or silently skip wherever no server exists, including CI. A fourth
    `packages/db` package was already rejected by D012.
-   **Tooling constraint:** `drizzle-kit` loads the schema through a
    CommonJS resolver that cannot import the ESM-only `@gpa/shared`, so
    `schema.ts` mirrors the four status values instead of importing
    them. A compile-time equality check fails the typecheck if the two
    ever diverge, and the database is the actual enforcement point.
-   **Limitation:** PGlite is the same engine and SQL semantics but not
    the managed server this project will deploy against. Server version,
    extensions, role and permission behaviour, connection pooling
    under load, and `pg`'s own wire-protocol path remain unverified
    until a real PostgreSQL instance exists. Nothing here shows a
    production migration.
-   **Implication:** A schema change is two steps --- edit the schema,
    regenerate and commit the SQL. The migrator records applied
    migrations in `drizzle.__drizzle_migrations`, so a second run is a
    no-op; migrations in this repository are additive and never drop or
    rewrite records.

## D022 --- Ownership is structural, and no endpoint may use it yet

-   **Date:** 2026-10-23
-   **Decision:** Every user-owned table carries a `user_id` that
    references `users.id`. `users.id` is the authentication provider's
    opaque subject (`user_...`), stored as text: not an email, not a
    client-supplied value, and not a generated local id that would have
    to be mapped back. The foreign key is `ON DELETE RESTRICT`, so an
    owner with records cannot be deleted as a side effect.
-   **Repository rules:** every read and write takes `userId` and puts
    it in the SQL predicate, never as a post-filter, so another user's
    row is never loaded and then discarded. A row owned by someone else
    is reported as absent rather than forbidden, because the data layer
    must not reveal that an id exists.
-   **Reason:** Retrofitting ownership onto existing rows is a data
    migration with a real chance of misattribution, so it is designed in
    from the first table (D009).
-   **Scope boundary:** D015 still holds. There is no session code, no
    endpoint, and no way for a client to influence a `user_id`; the only
    writers are tests that insert a synthetic owner directly. The first
    authenticated request will create the user row from a verified
    subject.
-   **Implication:** Deleting a user is deliberately not a supported
    operation yet. Removing an account with academic history needs an
    explicit export-and-confirm flow rather than a cascade.

## D023 --- Semester identity, statuses, and the one-active rule

-   **Date:** 2026-10-23
-   **Decision:** A semester has a uuid, an owner, a required name
    (1--80 characters, trimmed) and academic year (1--20 characters,
    trimmed), nullable `start_date` and `end_date`, a lifecycle status of
    `setup`, `active`, `completed`, or `archived`, and
    `created_at`/`updated_at` timestamps with time zone. Name is not
    unique, because the same name may legitimately reappear in another
    academic year (P09 repeats this for subjects).
-   **Active semester:** at most one per user, enforced by a partial
    unique index on `(user_id) WHERE status = 'active'` rather than by
    application code. An active semester must have both dates; a draft
    may exist without them, because a student often knows the semester
    before the college publishes its dates.
-   **Activation:** `activateSemester` demotes the outgoing semester and
    promotes the target in one transaction, demoting first because the
    index is immediate rather than deferrable. The caller must state
    what the outgoing semester becomes (`setup`, `completed`, or
    `archived`). Demoting to `completed` asserts the term finished, while
    `archived` only removes it from the current context; the repository
    refuses to guess which one the user means. Activating the already
    active semester is a no-op.
-   **Reason:** "Current semester" is a single fact, and expressing it as
    a column plus an index means no future code path can create two
    currents. Date-bounded activeness keeps "today" meaningful for the
    Today dashboard and attendance.
-   **Implication:** P08 owns the wording that asks the user what happens
    to the outgoing semester. No delete path exists: history is preserved
    by status, and a destructive delete would need its own reviewed
    design.

## D024 --- Calendar dates stay calendar dates

-   **Date:** 2026-10-23
-   **Decision:** Semester boundaries are `date` columns holding
    calendar dates, validated as `YYYY-MM-DD` and transported as the same
    string. They are never converted to an instant and back.
    `created_at`/`updated_at` are `timestamptz` and cross the API as ISO
    instants.
-   **Cause established:** `pg` parses a `date` column into a JS `Date`
    at local midnight, and any later UTC conversion moves the day
    backwards for every time zone east of UTC. On this machine
    (Asia/Calcutta) `2026-07-01` becomes `2026-06-30`, which would shift
    a semester boundary by a day, and the Drizzle date column would then
    slice that shifted instant. PGlite returns dates as strings, so the
    test engine alone would not have caught it.
-   **Fix:** the connection pool installs an identity parser for the
    `date` OID (1082) and leaves every other OID on the driver default.
    The override is pool-scoped rather than global, and a test asserts
    both halves: dates come back unchanged, timestamps still parse to
    `Date`.
-   **Implication:** Timetable times (P12) are wall-clock times in one
    place, not instants, and will need their own decision; nothing here
    commits them to UTC. Any future column that holds a calendar date
    must use `date` and must not be routed through a `Date` object.

## D025 --- User data requires a verified Clerk session (D015 resolved)

-   **Date:** 2026-10-24
-   **Decision:** The first data endpoints (`/semesters`) sit behind one
    server-side boundary, `apps/api/src/auth/session.ts`. When
    `CLERK_SECRET_KEY` **and** `CLERK_PUBLISHABLE_KEY` are both present,
    `clerkMiddleware()` from `@clerk/express` 2.1.82 verifies the session
    before any body parser or handler runs, and `getAuth()` reads the
    result. The `userId` handed to the repository comes from that
    verified subject and from nowhere else: no header, query parameter,
    body field, or client-side variable can name the owner.
-   **Honest degradation:** without both keys the boundary reports
    `configured: false` and every semester route answers **503
    `auth_not_configured`**; without `DATABASE_URL` they answer **503
    `database_not_configured`**; a configured server receiving a request
    with no session answers **401 `unauthenticated`**. An empty resolved
    identity counts as no identity, so a boundary that returned `""`
    could never become an owner id that every query silently matches.
    `GET /health` keeps working in all three cases, and the boot log
    says plainly which piece is missing.
-   **Reason:** D015 forbade reading user data without a verified
    session while P08 needed semester endpoints for its UI. The options
    were a fake local owner (a production-shaped lie), unauthenticated
    endpoints (a real hole), or building the boundary. Only the third
    satisfies the rule.
-   **Rejected alternatives:** a `?userId=` or `X-User-Id` development
    header --- rejected because a client-supplied id is exactly what
    D009/D022 forbid and it would be hard to remove later; failing boot
    when Clerk keys are absent --- rejected because `/health`, the app
    shell, tests, and CI must run with no credentials (D016 keeps the
    API bootable); mounting verification inside individual routes ---
    rejected because one wrapper at registration cannot be forgotten by
    the next endpoint.
-   **Limitation:** no real Clerk instance exists in this workspace, so
    nothing has verified a token against Clerk's servers. The HTTP tests
    inject a stub boundary whose verifier reads a test-only header (a
    fixture, never read by production code), and the unconfigured path
    is exercised against the real process. Real sign-in and two-account
    isolation over HTTP remain unverified until real keys exist.
-   **Implication:** every new data route must use the same `guarded`
    wrapper; a route registered outside it is a bug. Setting only one
    Clerk key does not enable sign-in, and the client must keep sending
    no owner id of any kind.

## D026 --- The browser calls same-origin paths, and Clerk loads only with a key

-   **Date:** 2026-10-24
-   **Decision:** The web app embeds no API origin by default:
    `VITE_API_BASE_URL` is empty, and the Vite dev server proxies
    `/semesters` and `/health` to `http://localhost:3001`, so requests
    are same-origin in development and same-host in production --- no
    CORS, no origin to misconfigure. `main.tsx` reads the Clerk
    publishable key: when it is absent the app renders with no auth SDK
    at all (the provider is a dynamic import, so a keyless build ships
    no Clerk code), and `AcademicsPage` lazy-loads Clerk's `SignIn` only
    for the view that needs it.
-   **Reason:** an origin baked into the bundle is a second
    configuration surface that breaks silently in exactly the
    environment that differs; and loading an auth SDK nobody configured
    would make the app look like it has sign-in when it does not.
-   **Implication:** production should serve the API and the static app
    from one host --- the proxy exists for `pnpm dev` only. Without a
    publishable key the Academics screen states that sign-in is not
    configured instead of rendering a form whose saves would fail.

## D027 --- Every semester API failure has a state the UI must show

-   **Date:** 2026-10-24
-   **Decision:** Five routes: `GET /semesters` (list), `POST
    /semesters` (201), `GET /semesters/:id`, `PATCH /semesters/:id`, and
    `POST /semesters/:id/activate`. Failures map one-to-one to states:
    `422 validation_failed` carries per-field `issues`, `409
    active_semester_conflict` marks two activations racing, `404
    semester_not_found` covers a missing **or foreign** row (D022), `401`
    means no session, and `503` means the server cannot verify a session
    or reach the database. The client parses every response against the
    shared zod schemas, and `AcademicsPage` has an explicit view for
    loading, empty, validation error, refusal, sign-in required, and
    request failure --- never an empty list standing in for a failed
    request.
-   **Activation wording (the choice D023 left to P08):** the UI asks
    what the outgoing semester becomes and offers exactly the three
    legal targets --- archive (default), mark completed, return to draft
    --- each labelled with what it means. The repository still demotes
    the outgoing row before promoting the target in one transaction, so
    a duplicate submit or stale click either no-ops (already active) or
    fails with `409`, and the page blocks resubmission while a request
    is in flight.
-   **Reason:** a foreign row must read as absent while a genuine race
    must not masquerade as one, and activation must not silently guess
    what the outgoing semester becomes --- the refusal D023 made
    explicit.
-   **Implication:** the web tests cover each view state and the API
    tests cover guards, validation, conflict, and two-owner isolation,
    but both use the injected boundary (D025). None of them prove Clerk
    verification itself.

## D028 --- Subject ownership is a composite foreign key; names are not unique

-   **Date:** 2026-11-05
-   **Decision:** A subject stores `semester_id` and `user_id`, and the
    database enforces `(semester_id, user_id)` against a unique
    `semesters(id, user_id)` key through
    `subjects_semester_owner_fk` with `ON DELETE RESTRICT`. A subject
    therefore cannot reference a semester that does not exist, or one
    whose owner differs from the subject's owner, even through direct
    SQL. The repository still filters every read and write by both ids
    in SQL; routes verify semester ownership first and report a
    missing/foreign semester as 404. A late FK rejection is mapped to
    `SubjectOwnershipError` and the same 404 response.
-   **Name uniqueness:** no unique constraint exists on subject names,
    globally or per semester. P09 explicitly requires the same name in
    different semesters, does not require per-semester uniqueness, and
    forbids treating the name as identity. Identity is the generated
    subject id; duplicate names within one semester are allowed and
    covered by tests.
-   **Reason:** Application-only checks can be bypassed by a script, a
    maintenance query, or a future endpoint. The project already repeats
    validation as database constraints (D021--D023), and a plain
    `semester_id` foreign key alone would still permit a mismatched
    `user_id`.
-   **Rejected alternative:** Dropping `user_id` from subjects and
    joining `semesters` on every query. It would remove the redundancy,
    but makes the common ownership scope indirect and forces every
    future subject query to carry a join; the composite key is additive
    and cheap.
-   **Implication:** Future tables that store both `semester_id` and
    `user_id` should use the same composite pattern. The extra
    `semesters(id, user_id)` unique index is redundant to the primary key
    but deliberate: it is the target the composite key requires.

## D029 --- Subject management is URL-scoped and keyed by semester

-   **Date:** 2026-11-05
-   **Decision:** P10 is a nested Academics screen, not a top-level
    navigation module. `/academics/subjects` is the list and create view;
    `/academics/subjects/:subjectId?semester=<id>` is the detail and edit
    view. The selected semester is part of the URL. With no selection it
    defaults to the active semester, then to the first semester when none
    is active. Changing the selection returns to the list and unmounts the
    previous semester's list/detail view, and the detail view also rejects
    a response whose `semesterId` does not match the selected semester.
-   **Identity and scope:** every API path is nested under the semester
    id and every subject link uses the subject id, never the name. No
    request carries an owner id; the server derives the owner from the
    verified session. The UI exposes list, detail, create, and edit only.
    It does not expose delete, even though the P09 API supports it,
    because delete is outside the canonical P10 scope.
-   **Reason:** a URL-addressable selection makes deep links and refreshes
    deterministic, and keying the child views by semester makes stale
    cross-semester rendering structurally impossible rather than a
    timing-dependent cleanup. The active-first fallback matches the
    "current semester" context P08 already established.
-   **Rejected alternatives:** rendering subjects inside the existing
    semester page with local selection state would make deep links and
    detail routes unavailable and leave more cleanup paths to get wrong.
    A global selected-semester context would add state outside the URL and
    risk leaking one semester's view into another. Adding a top-level
    Subjects navigation item would imply a module that does not exist
    independently of Academics.
-   **Implication:** later semester-scoped screens (timetable in
    P13, attendance in P18/P20) should use the same URL selection and
    keyed-view pattern unless a documented reason justifies a different
    context. Optional subject metadata remains unassigned: P10 does not
    add code, faculty, credits, colour, icon, or attendance targets.

## D030 --- The timetable has three layers, and a rule never holds a date

-   **Date:** 2026-11-06
-   **Decision:** The timetable is four relational shapes, each added by
    the milestone that needs it: `timetable_slots` (a recurring weekly
    rule, P12), `day_exceptions` plus `day_exception_slots` (a
    date-scoped holiday or special day, P14), and `class_occurrences`
    (one dated, planned class, P15). A slot carries a weekday and
    wall-clock times and never a calendar date; an occurrence carries a
    date and its own copied times and never a weekday rule. Attendance
    (P17) will reference an occurrence, never a slot.
-   **Reason:** `AGENT_INSTRUCTIONS.md` section 4 and MAIN_PLAN section
    7 require timetable rules, dated classes, and attendance to stay
    separate, and D004/D005 require a holiday or one-off schedule to
    leave the weekly timetable untouched. One table with a nullable date
    and a recurrence flag would be both a rule and an event, so a single
    holiday could be stored by editing the weekly row --- exactly the
    mutation those decisions forbid.
-   **Rejected alternatives:** one `classes` table with a
    `recurring boolean` would force every query to filter on which mode
    it is in and give the same class two identities; generating dated
    classes at read time with no stored occurrence would leave
    attendance (P17) without a stable row to point at and let a past
    class change when a slot is edited; storing exceptions as dated
    slot rows collapses the layers the same way.
-   **Implication:** editing a slot can never rewrite an occurrence, and
    cancelling a date never touches a slot. P13 edits slots, P14 edits
    exceptions, and P16 reads both while labelling which is which. A
    feature that seems to need a date on a slot is really asking for an
    exception or an occurrence.

## D031 --- A slot is a weekly wall-clock rule with a subject and an effective range

-   **Date:** 2026-11-06
-   **Decision:** `timetable_slots` stores `id`, `semester_id`,
    `user_id`, `subject_id`, `day_of_week` (smallint, ISO 1--7,
    Monday = 1, matching PostgreSQL `isodow`), `start_time`/`end_time`
    (`time` without time zone), optional `room` (trimmed, 1--80
    characters), `class_type` (`lecture`, `practical`, `tutorial`,
    `other`; default `lecture`), optional `active_from`/`active_to`
    (calendar dates inside the semester, inclusive), optional
    `archived_at`, and timestamps. A subject is required: a class with
    no subject cannot be labelled or counted for attendance. The
    subject's name is the label, so no name is copied onto the slot, and
    no `faculty` column is added while subjects have none (P10 deferred
    subject metadata).
-   **Effective range:** both dates null means the whole semester. A
    timetable that changes mid-semester is an end date on the old slot
    plus a new slot for the new pattern, never an edit of a past
    occurrence. The range is validated against the semester dates, and
    P12 refuses a semester without dates when a bounded range is
    required.
-   **Validation:** end strictly after start; no class may cross
    midnight. Times travel as zero-padded `HH:MM` 24-hour strings and
    are stored as `time`; a database `CHECK` repeats
    `end_time > start_time`, as the project already does for dates
    (D021--D023).
-   **Overlap policy:** within one semester, two non-archived slots may
    not overlap on the same weekday. P12 enforces this in the repository
    inside a transaction that locks the semester row, so two concurrent
    writes cannot both pass the check, and backs it with a partial
    unique index on
    `(semester_id, day_of_week, start_time, end_time) WHERE archived_at IS NULL`
    for exact duplicates. Overlaps are rejected: a student cannot attend
    two classes at once. An explicit "allow overlap" escape hatch is
    deferred until the owner needs one, because it must be a deliberate,
    visible choice rather than a default.
-   **Rejected alternatives:** a PostgreSQL `EXCLUDE` range constraint
    would prove mutual exclusion structurally, but it needs the
    `btree_gist` extension, which is unverified on the intended managed
    database; enabling an extension in production is its own decision.
    A find-then-insert check without the per-semester lock would let a
    race create a conflict.
-   **Implication:** `active_from`/`active_to` belong in P12 because
    without them a slot added in week 8 would generate classes for weeks
    1--7 when P15 first runs. Removing a slot is governed by D035.

## D032 --- An occurrence is a dated snapshot, filled idempotently from rules

-   **Date:** 2026-11-06
-   **Decision:** `class_occurrences` stores `id`, `semester_id`,
    `user_id`, `subject_id`, nullable `source_slot_id` and
    `source_exception_slot_id` (at most one set), `date`,
    `start_time`/`end_time`, optional `room`, `class_type`, `status`
    (`scheduled` or `cancelled`), and timestamps. Date, times, room,
    class type, and subject id are copied from the rule when the row is
    created, so a later slot edit cannot rewrite what was planned for
    that day. The subject's name is not copied: `subject_id` is the
    stable identity, a rename is a label change rather than a historical
    fact, and the subject row cannot be deleted while occurrences
    reference it (D035).
-   **Status scope:** only `scheduled` and `cancelled` are stored.
    MAIN_PLAN also lists `completed`, but whether a class was held is an
    attendance fact (P17); storing it here would create a second source
    of truth for the same thing. A class whose time has passed is not
    silently "completed".
-   **Idempotency:** a partial unique index on
    `(source_slot_id, date) WHERE source_slot_id IS NOT NULL`, and a
    unique index on `source_exception_slot_id WHERE source_exception_slot_id IS NOT NULL`
    (a one-off class belongs to exactly one date), make a second
    generation run insert nothing. Generation uses
    `ON CONFLICT DO NOTHING` and never updates, deletes, or renumbers
    existing rows, so re-running is always safe.
-   **Generation scope (P15):** on demand, for an explicit semester and
    date range clamped to the semester's start and end dates. There is
    no background scheduler and no rolling-window daemon: a caller asks
    for what it needs and gets the same rows back each time. A semester
    without dates cannot generate. Holidays insert nothing; a special
    day inserts from its own one-off classes (D033). Occurrences that
    already exist on a date later marked a holiday are reconciled
    explicitly to `cancelled` --- rows and any recorded attendance stay.
-   **Manual occurrences:** `source_slot_id` is nullable so a later
    milestone can add a one-off class by hand, but P15 only generates
    from rules and adds no manual-add UI.
-   **Reason:** P15's hard acceptance criterion is that repeated
    generation does not duplicate classes, and P17/P20 require
    attendance history to survive timetable edits. A snapshot plus a
    nullable source is the smallest shape that satisfies both without a
    versioned slot table.

## D033 --- Date exceptions are one record per date, and a special day owns its classes

-   **Date:** 2026-11-06
-   **Decision:** `day_exceptions` stores `id`, `semester_id`, `user_id`,
    `date`, `kind`, optional `reason` (trimmed, 1--200 characters), and
    timestamps, with `UNIQUE (semester_id, date)`. `kind` has exactly two
    values: `holiday` and `special_schedule`. `day_exception_slots`
    stores `id`, `exception_id`, `semester_id`, `user_id`, `subject_id`,
    `start_time`/`end_time`, optional `room`, `class_type`, and
    timestamps --- the classes that happen on that one date. A special
    day's classes therefore never enter `timetable_slots`, and marking a
    holiday never edits a recurring row.
-   **Semantics:** a `holiday` means no ordinary classes are generated
    for that date, adds no class, and is not an absence (D004). A
    `special_schedule` replaces that date's classes with its own list,
    which may be empty (a day of cancelled classes). Dates are calendar
    dates (D024) and must fall inside the semester range; the repository
    validates that because a `CHECK` cannot read another table.
-   **Narrowed kinds:** MAIN_PLAN lists `cancelled_classes` and `other`
    as possible kinds. They are not adopted because a holiday with a
    reason already expresses "no classes" and an `other` kind has no
    defined behaviour. Adding an enum value later is additive;
    introducing a state with no rule is not. This is a deliberate
    resolution of an ambiguity in the plan, not an oversight.
-   **Why one exception per date:** two records for one date would need a
    precedence rule, and nothing in the product needs two. If that ever
    changes, the unique constraint should be revisited deliberately
    rather than worked around.
-   **Reconciliation:** marking a date as a holiday after occurrences
    exist does not delete them; P14 offers to cancel the affected future
    occurrences explicitly, preserving attendance. Removing a special
    day after its classes have occurrences needs the same explicit
    choice, so one-off slots are referenced with `ON DELETE RESTRICT`
    (D035).
-   **Reason:** MAIN_PLAN requires a unique exception per semester/date
    and a preview-then-save flow; separating the one-off classes from
    the exception record keeps both editable without rewriting either.

## D034 --- Timetable times are wall-clock, and "today" is decided by the client

-   **Date:** 2026-11-06
-   **Decision:** Slot and occurrence times are `time` without time zone
    and travel as `HH:MM` strings. They are never combined with a date on
    the server to form an instant, never converted to UTC, and never
    parsed through a JavaScript `Date`. Calendar dates stay `date` values
    read as strings, using the pool parser installed in D024. There is no
    timezone column and no per-user timezone setting yet.
-   **"Today":** any endpoint that needs today or the current class takes
    an explicit date or range from the client; the server never infers a
    day from its own clock or host timezone. A browser resolves today in
    the student's local time, which is the only place the local calendar
    is known. P16 and P27 must pass the date explicitly rather than
    calling `new Date()` on the server.
-   **Class length:** a class must end on the same calendar day
    (`end_time > start_time`). An overnight class is out of scope;
    supporting one needs a different representation and a new decision.
    No daylight-saving arithmetic is needed because no instant exists:
    09:00 is 09:00 on every date.
-   **Limitation:** a student who travels across time zones sees the
    times as entered, which is correct for a college timetable. If a
    per-user timezone ever matters, it is a settings decision, not a
    silent server-side conversion.
-   **Reason:** D024 established that converting calendar dates through
    `Date` shifts days on this machine (Asia/Calcutta). Timetable times
    have the same failure mode with a smaller blast radius, and
    attendance percentages and "next class" would inherit it.

## D035 --- Timetable ownership is structural, and history is archived, not deleted

-   **Date:** 2026-11-06
-   **Decision:** Every timetable table carries `semester_id` and
    `user_id` and uses the D028 composite pattern: `(semester_id,
    user_id)` references the existing `semesters(id, user_id)` unique key
    with `ON DELETE RESTRICT`. A subject reference uses `(subject_id,
    semester_id, user_id)`, and a slot or special-day reference uses
    `(id, semester_id, user_id)`, so a row cannot point at a subject,
    slot, or special day of another semester or another owner even
    through direct SQL. The P12 migration adds the unique constraints
    those keys need --- `subjects(id, semester_id, user_id)`,
    `timetable_slots(id, semester_id, user_id)`, and
    `day_exceptions(id, semester_id, user_id)` --- as additive
    constraints: they build indexes and rewrite no rows. Repositories
    keep filtering every query by `user_id` and semester, and routes keep
    reporting a foreign or missing row as 404 rather than forbidden.
-   **Deletion policy:** a semester or subject with timetable rows cannot
    be deleted (`RESTRICT`), and a slot referenced by an occurrence
    cannot be deleted either. "Remove" is then `archived_at`, which
    stops future generation and leaves the dated history intact. A slot
    with no occurrences may be hard-deleted because nothing historical
    depends on it, and a special day whose one-off classes have
    occurrences follows the same rule. Attendance (P17) will reference
    occurrences with the same guarantee.
-   **Reason:** `AGENT_INSTRUCTIONS.md` section 4 forbids silently
    rewriting historical occurrences or attendance, while P13 needs a
    working remove action. Archiving is the smallest mechanism that
    satisfies both and keeps a slot's identity available to the
    occurrences that already name it.
-   **Implication:** "delete" in a timetable context means archive once
    history exists, and the UI must say which is happening. Nothing in
    P12, P14, or P15 cascades a delete into occurrences. Export and
    confirm for a whole semester remains the future policy in D023.

## D036 --- Slot writes validate under a semester lock, and overlap is a live-range rule

-   **Date:** 2026-11-06
-   **Decision:** P12 implements `timetable_slots` with the columns from
    D031 plus the composite targets D035 names:
    `subjects(id, semester_id, user_id)` and
    `timetable_slots(id, semester_id, user_id)` are unique, and the slot
    carries two composite foreign keys --- `(semester_id, user_id)` to
    `semesters(id, user_id)` and `(subject_id, semester_id, user_id)` to
    `subjects(id, semester_id, user_id)` --- both `ON DELETE RESTRICT`.
    Every create and update opens a transaction, locks the owning
    semester row with `SELECT ... FOR UPDATE`, validates the merged
    record, checks overlaps, then writes; the lock order is always
    semester then slot. Overlap means two live (non-archived) slots in
    one semester on the same weekday whose half-open `[start, end)` ranges
    intersect. The partial unique index
    `timetable_slots_exact_duplicate` backs the same rule for identical
    times, and a unique-constraint rejection maps to the same overlap
    error.
-   **Effective ranges and overlap:** overlap deliberately ignores
    `active_from`/`active_to` and compares the weekly rule, which is the
    literal D031 policy. Replacing a rule at the same weekday and time
    therefore means removing or archiving the old slot first, even when
    the effective ranges would not meet; making overlap range-aware would
    be a new decision and a change to the index. Other weekdays, other
    semesters, adjacent slots, and archived slots never conflict.
-   **Serialization:** `HH:MM` is the contract format; PostgreSQL returns
    a `time` value as `HH:MM:SS`, which is truncated to five characters on
    read. No `Date` is involved and there is no timezone conversion
    (D034).
-   **Scope:** P12 exposes repository functions only. The editor and its
    HTTP routes are P13; date exceptions are P14; occurrences and
    archive-instead-of-delete are P15. Deletion in P12 is a hard delete
    because no occurrence table exists yet, which D035 permits for
    unreferenced slots.
-   **Migration:** `0002_typical_pandemic.sql` is additive. The generated
    SQL placed the new `subjects` unique constraint after the foreign key
    that needs it, so the constraint was moved to the first statement of
    the same migration; a fresh PGlite applies the whole sequence in both
    new test files, and re-applying is a no-op.
-   **Reason:** the repository check produces a field-level, explainable
    error, the lock closes the check-then-insert race a plain read would
    leave open, and the partial index protects direct SQL and future
    callers.
-   **Limitation:** PGlite is single-connection, so real write contention
    has never been exercised; the lock's behavior under two live
    connections remains unverified until a PostgreSQL server exists. A
    subject that a slot uses cannot be deleted (the database refuses it),
    but the existing subject delete endpoint has no mapping for that
    rejection yet.

## D037 --- Attendance is two tables: current state plus append-only history

-   **Date:** 2026-11-11
-   **Decision:** Attendance is stored in two tables. `attendance_records`
    holds the current state (status `present`/`absent`/`excused`, note,
    immutable `marked_at`, `created_at`/`updated_at`) and
    `attendance_record_history` is an append-only audit log of every create
    and every effective update. Pending/unmarked is the absence of a row;
    `not-held` is an occurrence whose status is `cancelled`, and creating
    attendance for a cancelled occurrence is rejected. There is no unmark
    operation and no `deleteAttendance`. `marked_at` never changes on
    update; `updated_at` changes only when status or note changes, and a
    no-op patch writes neither a row update nor a history row.

    Ownership follows D035: `attendance_records` carries `(occurrence_id,
    semester_id, user_id)` with a composite foreign key to
    `class_occurrences(id, semester_id, user_id)` (`ON DELETE RESTRICT`)
    and `(semester_id, user_id)` to `semesters(id, user_id)`
    (`ON DELETE RESTRICT`), plus `UNIQUE(occurrence_id)` and a composite
    unique target `(id, semester_id, user_id)` for the history reference.
    `attendance_record_history` carries `(attendance_record_id,
    semester_id, user_id)` referencing that composite target, an actor
    foreign key to `users.id`, and a semester-owner foreign key, all
    `ON DELETE RESTRICT`. Note length is enforced by `CHECK` constraints
    on both tables. There is no `subject_id` denormalization; joins go
    through `class_occurrences`.

    History rows are immutable at the database level: a PL/pgSQL trigger
    function `attendance_record_history_immutable()` raises on both
    `BEFORE UPDATE` and `BEFORE DELETE`, and the repository exposes no
    update or delete path for history. History is inserted in the same
    transaction as the state change, with lock order occurrence ->
    attendance record -> state update -> history insert. Duplicate creation
    maps a unique-constraint violation to `AttendanceConflictError` rather
    than upserting. Failed history insertion rolls back the whole
    transaction.

    `listAttendanceHistory` returns rows ordered by `changed_at ASC, id ASC`
    and is backed by the composite index
    `(attendance_record_id, changed_at, id)`; the history table also keeps
    `(semester_id, user_id)` and `(actor_user_id)`. `listAttendance` is
    backed by `(user_id, semester_id)`.
-   **Concurrency:** PGlite is single-connection, so real multi-connection
    contention is unverified; the lock order is implemented as specified
    and documented honestly.
-   **Scope:** P17 implements the data model, domain errors, repository,
    migration, tests, and docs only. API routes, frontend marking UI,
    summaries/percentages, unmarking, deletion, and occurrence/timetable
    changes are deferred to later phases (P18-P20).
-   **Migration:** `0005_overconfident_abomination.sql` is additive.

## D038 --- Attendance summaries count current records, and a target is a projection

-   **Date:** 2026-11-26
-   **Decision:** P19 reports attendance from the current
    `attendance_records` rows only. History stays audit-only and never
    feeds a calculation. There is no summary snapshot table: every
    request recomputes from current state, so a correction changes the
    numbers immediately, while planned occurrences remain frozen (D032).
-   **Denominators:** The headline percentage is strict:
    `attendancePercentage = present / marked × 100`. `marked` counts held
    occurrences that currently have an attendance row, and
    `marked = present + absent + excused`. `excused` stays in the
    denominator and out of the numerator. A secondary
    `excusedInclusivePercentage = (present + excused) / marked × 100` is
    reported alongside it. Both are `null` when `marked = 0`; a missing
    mark is never rendered as 0%.
-   **Excluded classes:** Unmarked classes are excluded from every
    percentage and reported separately, because "no record" is not
    "absent". Cancelled occurrences are excluded entirely, including any
    attendance rows attached to them; those rows are surfaced as the
    diagnostic `markedCancelledCount`, which is not an occurrence count
    and appears in no occurrence equation. A scheduled occurrence whose
    date is after `asOf` is excluded until `asOf` reaches it.
-   **Occurrence counts:** `totalOccurrenceCount`, `heldCount`,
    `upcomingCount`, `cancelledCount`, `markedCount`, `presentCount`,
    `absentCount`, `excusedCount`, `unmarkedCount`,
    `remainingPotentialCount`, and `markedCancelledCount` are the only
    count fields. `scheduledCount` is deliberately absent because it was
    ambiguous: it could mean all occurrences or only scheduled-status
    ones. The enforced invariants are
    `totalOccurrenceCount = heldCount + upcomingCount + cancelledCount`,
    `heldCount = markedCount + unmarkedCount`,
    `markedCount = presentCount + absentCount + excusedCount`, and
    `remainingPotentialCount = unmarkedCount + upcomingCount`. Semester
    totals are summed from the grouped subject rows, so they reconcile
    field by field rather than being computed by a second query.
-   **Pooled overall percentage:** The semester percentage is
    `Σpresent / Σmarked`, never an unweighted average of subject
    percentages. One present out of one marked and none out of ten is
    1/11, not 50%.
-   **`asOf`:** Required on every summary request, a `YYYY-MM-DD`
    calendar date supplied by the client from the student's local
    calendar (D034). The server never infers today, never defaults
    `asOf` to the range end, and never reads its own clock. `asOf` is an
    absolute cutoff independent of `from`/`to`: it may fall outside the
    range, in which case either every in-range class is held
    (`asOf > to`) or none is (`asOf < from`), both well-defined.
-   **Semester dates:** `from` and `to` are supplied together or not at
    all. Omitted, the semester's own start and end dates are the range,
    and a semester missing either date returns 422
    `semester_dates_required` instead of a partial summary. Explicit
    bounds are inclusive and clamped to the semester's dates when both
    exist; a clamped range that no longer intersects the semester
    returns 422 `range_outside_semester`.
-   **Generated-only completeness:** A summary counts stored
    `class_occurrences` only. The GET never generates, writes, or
    backfills, and the response carries `generatedOnly: true`. No
    expected-class count is invented; the UI states the limitation and
    offers the existing generate action for the selected range.
-   **Target calculator:** The optional `target` is an integer 1--100
    query input, never persisted. Every remaining potential class is
    assumed to be recorded eventually: a present mark raises the
    numerator, while absent and excused marks do not. With `m` = marked,
    `p` = present, `R` = `unmarked + upcoming`, and `d = m + R`, all
    decisions are integer-safe (`p × 100 >= T × m`, and
    `xmin = ceil((T × d − 100p) / 100)`). The four states are
    `no_data` (`m = 0` and `R = 0`), `achieved` (`xmin <= 0`, secured
    even if every remaining class is missed), `reachable`
    (`0 < xmin <= R`), and `unreachable` (`xmin > R`). `neededToReach` is
    `null` for `no_data` and `unreachable`, `0` for `achieved`, and
    `xmin` for `reachable`; `canMiss` is `null` in the same two states,
    `R` for `achieved`, and `R − xmin` for `reachable`.
    `maxPossiblePercentage` is `null` only for `no_data`.
    `currentlyAtOrAboveTarget` is a separate boolean, because a student
    can be above the target now without having secured it.
-   **Rounding and display:** Percentages are computed exactly from
    integers and rounded half-up to two decimal places in the API; the
    UI may show one decimal. Rounding is presentation only and never
    changes a state decision.
-   **Scope:** P17/P18 contracts, repositories, and marking behavior are
    unchanged. No schema change, no migration, no snapshot table, no
    persisted target, no automatic generation, and no second generation
    implementation. The P18 gap that allows a `PATCH` on a cancelled
    occurrence is left in place deliberately and handled here by
    exclusion plus `markedCancelledCount`; a guard is a separate change.
-   **Migration:** None. P19 adds no table, column, or index.

## D039 --- Tasks are owner-scoped, archivable, and academically optional

-   **Date:** 2026-11-28
-   **Decision:** P21 stores tasks in one `tasks` table owned directly by
    `user_id` (text, foreign key to `users.id`, `ON DELETE RESTRICT`),
    because a personal task has no semester from which ownership could be
    derived: a task is valid with only a title. `semester_id` is optional
    and `subject_id` is optional but requires `semester_id`. Both use the
    D028/D035 composite pattern --- `(semester_id, user_id)` to
    `semesters(id, user_id)` and `(subject_id, semester_id, user_id)` to
    `subjects(id, semester_id, user_id)`, both `ON DELETE RESTRICT` ---
    plus `CHECK (subject_id is null or semester_id is not null)`. Deleting
    an owner, semester, or subject that a task references is refused by
    the database; nothing cascades, and a task is never deleted as a side
    effect of an academic record changing.
-   **Status:** Four values --- `inbox`, `todo`, `in_progress`, `done` ---
    defaulting to `inbox`. This adapts `MAIN_PLAN.md`'s five-value list,
    which permits a simpler coherent model: archiving is `archived_at`,
    orthogonal to status, so an archived task keeps the status it had
    (D035's archive-not-delete convention applied to a record with no
    dated history). Transitions are unrestricted; ordering rules are
    P23's.
-   **Completion timestamp:** `completed_at` is `timestamptz`,
    server-derived, never client-settable, and follows exactly one rule:
    it is `null` whenever the task is not `done`, and it is set the first
    moment the task becomes `done`. Therefore creating a task directly as
    `done` sets it; a transition from any non-done status to `done` sets
    it; a write that leaves an already-done task `done` preserves the
    existing value and never refreshes it; a transition from `done` to
    any non-done status clears it; and archiving or restoring never
    changes it, because neither touches `status`. Two `CHECK` constraints
    require exactly that coherence: `status <> 'done' or completed_at is
    not null` and `completed_at is null or status = 'done'`. There is no
    immutability trigger equivalent to `marked_at`, because reopening
    must clear it.
-   **Dates and times:** `due_date` and `scheduled_date` are `date`
    columns holding calendar dates, validated as `YYYY-MM-DD` and
    transported as the same string (D024); they are never converted to an
    instant. `scheduled_time` is a `time` without zone with no date of its
    own (D034), validated against exactly
    `^(?:[01]\d|2[0-3]):[0-5]\d$`, and requires a `scheduled_date` ---
    `CHECK (scheduled_time is null or scheduled_date is not null)`. The
    server never joins the two into an instant and never infers the user's
    current calendar date. PostgreSQL returns a `time` as `HH:MM:SS`, so
    the repository normalizes it to `HH:MM` before returning a task; the
    stored seconds are an engine detail, not part of the contract.
    `estimated_minutes` is a nullable integer from 1 to 1,440. Priority is
    `low`/`normal`/`high`/`urgent`, defaulting to `normal`. `completed_at`,
    `archived_at`, `created_at`, and `updated_at` are instants
    (`timestamptz`) and cross the API as ISO strings.
-   **Whitespace:** A title or note made only of whitespace --- ordinary
    spaces, tabs, or newlines --- is rejected by the shared contract
    (`.trim().min(1)`) and by the database, which requires at least one
    non-whitespace character (`~ '[^[:space:]]'`) and bounds the length at
    200 and 2,000 characters. The two layers therefore agree rather than
    one silently accepting what the other refuses; notes mixing
    whitespace with text are accepted, and blank notes are an error rather
    than a silent `null`.
-   **Writes:** `updateTask` reads, merges, validates, and writes inside
    one transaction that locks the caller's task row with `SELECT ... FOR
    UPDATE`, so a concurrent partial patch cannot merge against stale
    state and silently drop another patch's field. No write is issued for
    an empty patch or for an archive/restore that would change nothing,
    matching D037's no-op rule. PGlite is single-connection, so real
    contention remains unverified.
-   **Deletion:** P21 exposes archive and restore only. There is no
    `deleteTask`; P23 owns delete/archive UX, and any future hard delete
    stays bounded by these foreign keys.
-   **Deviation:** canonical P21 lists an optional `topic_id`. Topics do
    not exist until P30, so the column is deferred; P25 adds the link
    together with the topic relationship policy. `MAIN_PLAN.md`'s `dueAt`
    is realised as `due_date`, per D024 and this decision.
-   **Scope:** shared contract, schema, generated migration, domain
    validation, repository, and tests. No routes, no UI, no Today-page
    integration, no filters beyond archived inclusion, and no change to
    attendance or timetable code. The subject-delete `ON DELETE RESTRICT`
    -> 409 mapping stays deferred to P25; the added task restriction makes
    that gap wider, not different.
-   **Migration:** `0006_confused_nebula.sql`, generated by `drizzle-kit
    generate`; additive (two enums and one table with its constraints and
    indexes). `0000`--`0005` are untouched. Its journal `when` was raised
    above `0005`'s because that earlier entry carries a future-dated
    timestamp and the migrator skips an entry whose `when` is not greater
    than the last applied migration, which would have silently skipped
    `0006` on an existing database.

## D040 --- P22 captures a title and lists the inbox, nothing else

-   **Date:** 2026-11-28
-   **Decision:** P22 exposes exactly two task endpoints. `GET /tasks`
    returns every non-archived task owned by the verified session user,
    newest first, by calling `listTasks(db, userId)` with its defaults; no
    status, date, priority, academic, or archived filter is offered,
    because P23 owns the inbox/today/upcoming/overdue/completed views and
    P26 owns search and sort. `POST /tasks` creates one task from a title
    alone. There is no detail, edit, complete, archive, restore, or delete
    route: an endpoint without a consumer is untested surface.
-   **Capture contract:** The accepted body is a strict route-level
    object with one field --- `title`, trimmed, 1--200 characters --- and
    every unexpected field is refused with `422 validation_failed` rather
    than dropped, so a request cannot set `userId`, a status, a priority,
    a note, a date, an estimate, or an academic link. The route narrows
    the contract locally instead of changing P21's
    `createTaskInputSchema`: the shared schema still describes every field
    a task can hold, which is what the repository validates against. After
    the title is validated the route calls the existing `createTask`, so
    the established defaults apply (`inbox`, `normal`, all optional fields
    null, `completed_at` null because the task is not done, `archived_at`
    null) without this route restating them.
-   **Inbox definition:** "Inbox" means every non-archived task, not the
    `inbox` *status* and not "has no date". Today the two readings coincide
    because nothing can set a status or a date yet; when P23 adds views and
    P24 adds planning fields, those views filter, while this page keeps
    showing everything captured and not archived.
-   **Ownership:** The owner is the verified session's `userId` only. No
    request field names an owner, and the repository repeats the scope in
    SQL, so another user's task reads as absent. The route rejects an
    academic reference outright, so no ownership mapping is needed on
    create.
-   **Transport:** `200 { tasks }` for the list and `201 { task }` for a
    create, with the payload parsed by the shared `taskSchema`. Errors keep
    the uniform envelope; `422` carries `fieldIssueSchema` issues whose
    `path` is `title` (or `input` for an unexpected key).
-   **UI:** `/tasks` is a real route promoted from planned to built in
    `App.tsx` and `navigation.ts` (D020), the Vite dev proxy gains
    `/tasks` so the browser's same-origin path reaches the API (D026), and
    the Today page's claim that task capture does not exist is corrected
    without any Today integration. Capture is one autofocused field
    submitted with Enter or the button; the typed title survives a refused
    capture and is cleared only after the server confirms it. After a
    create the list is reloaded from the server rather than inserted
    optimistically, so the screen never shows a task the API did not
    return. Loading, empty, unavailable, sign-in-required, error, and
    retry states are explicit, and sign-in reuses the lazy Clerk `SignIn`
    pattern from Academics.
-   **Failed captures reuse the read's states:** A create that fails with
    `401` or `503` puts the page into the same sign-in-required or
    unavailable view a read would, instead of reporting a form error
    beside the field. That is why the draft title is owned by
    `TasksPage` and passed to `QuickAddForm`: the form unmounts in those
    states, and the page holds the text so retry or a renewed session
    returns it intact. `QuickAddForm` keeps only its own local schema
    issues. Editing the title clears the server issue and the form error,
    which describe the value that was refused and are stale once it
    changes; local validation is unchanged. Retry is offered in every
    failure state, matching the subject and calendar panels, so recovery
    never needs a page reload.
-   **Scope:** No schema change, no migration, no new dependency, no
    TanStack Query, no new shared schema, and no change to the P21 shared
    contracts, domain, repository, or `tasks` table. No task detail, edit,
    completion, archive/restore, priority, notes, date/time, estimate,
    academic-link, search, sort, or recurrence feature. `completed_at` and
    archiving remain reachable only through the P21 repository, for P23.
-   **Verification:** 23 new API route tests against PGlite and the real
    Express app, and 19 new web tests (18 page tests plus one route
    assertion). Totals at the P22 gate: 584 API across 24 files and 160 web
    across 10 files, with `format:check`, `lint`, `typecheck`, `test`, and
    `build` all exit 0, and `db:generate` reporting no schema changes.
    Unverified: a real Clerk session, a real PostgreSQL server, and the
    page in a real browser.
