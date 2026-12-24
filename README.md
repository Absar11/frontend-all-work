# Frontend assignment: "What do I do first?" — All work Redesign

A redesign of the studio production **All work** screen built directly from the starter repo using vanilla HTML, CSS, and JavaScript (no build step required), reading live from `data/work-items.json` and `data/people-and-clients.json`.

![The starting screen](docs/starting-screen.png)

## The 3 questions at 10:00 AM

When a producer or account lead opens **All work** at 10 AM with 50 jobs across 5 clients, the three questions they most want answered in under 5 seconds are:

1. **What is burning right now (overdue, blocked, or due today) — and whose court is it in?**
2. **What is waiting on a client versus waiting on our own team?**
3. **Who is overloaded or holding up the most risk — and which client needs attention next?**

In the starting screen, all three questions were buried: rows were ordered by `WRD-101..WRD-150`, `blocked` / `in_progress` / `client_review` shared the exact same amber diamond icon, the current date (`2026-11-20`) wasn't shown anywhere, `done` items occupied 18% of vertical height inline, and initials (`SD`, `MK`, `AK`) had no names or workload summary.

---

## What I changed — removed, grouped, and moved (and why)

### Removed (visual noise, zero data lost)
- **Redundant repeated amber diamonds** for `blocked`, `in_progress`, and `client_review` — replaced with **distinct shapes and semantic colors**: red diamond-square for `Blocked`, slate-blue hollow ring for `Client review`, amber dot for `In progress`, muted triangle for `To do`, olive checkmark for `Done`.
- **Separate full-width `Brand` column** on rows where brand is redundant or secondary — merged cleanly beneath the client name as a subtle secondary line (and always shown in full inside the detail drawer).
- **Equal visual weight for completed rows** — `done` items no longer sit inline fighting for attention; they move to a collapsed **Completed (9)** section at the bottom (auto-expanded when filtering to Completed).

### Grouped (to answer all 3 questions in < 5 seconds)
- **Urgency-first triage sections (default view):**
  1. **Needs attention now** — Overdue + Blocked sorted worst-first (blocked+late → late on us → late waiting on client → blocked upcoming), showing exact relative deltas like `4d late` and ownership tags (`On us`, `On client`, `Blocked`).
  2. **Due today** — Everything due `Nov 20` highlighted in warm ochre.
  3. **Waiting on client** — Non-overdue `client_review` items grouped together so follow-ups happen in one sweep.
  4. **Coming up** — Remaining active `in_progress` and `todo` jobs ordered by due date.
  5. **Completed** — Collapsed by default to reclaim vertical focus.
- **Alternative live groupings:** one-click switch between **Urgency**, **Client**, **Owner**, and a flat sortable **Table** view.
- **Interactive Team & Client Load panel:** stacked horizontal bars built from real data showing who carries the most active and late/blocked risk (immediately surfacing **Mihir Kapoor**, **Pranav Shah**, and **Arjun Kale's 3 blocked jobs**). Clicking any person or client filters the board.

### Moved (nothing dropped — hidden behind a click or surfaced to the top)
- **Moved to the top:** dataset date anchor (`Fri, Nov 20, 2026`), dynamic headline summary (`10 overdue · 4 blocked · 5 due today`), and 5 clickable KPI triage cards breaking down overdue into `6 on us · 3 client · 1 blocked`.
- **Moved behind a click (slide-over Detail Drawer):** full owner cards (name + role + initials from `people-and-clients.json`), full ISO date + relative delta, work type, brand, quick jump links to filter by client or type, and a **session-only status switcher** to test live re-bucketing (unblock or complete a job and watch counts update immediately).
- **Moved to sidebar focus queues:** live-working links for `Shoots`, `Post`, `Deliveries`, focus queues (`Needs attention`, `Waiting on client`, `Due today`, `Completed`), and every `Client` with red overdue badges.

---

## Key features required by the brief

- **Laptop & phone responsive:** sidebar becomes a slide-out drawer on narrow viewports; table rows transform cleanly into scannable stacked triage cards on phones with zero horizontal overflow.
- **Light & dark themes:** warm editorial paper light theme and warm charcoal dark theme, respecting `prefers-color-scheme` and persisted in `localStorage`.
- **Real data & live filters:** reads directly from `data/work-items.json` and `data/people-and-clients.json`; supports search (title, ID, client, brand, owner name), client/owner/status/priority/type filters, sorting, and removable filter chips.
- **Three dataset states (switcher in top bar):**
  - **Normal (50)** — exact dataset from `data/work-items.json`
  - **Empty (0)** — dedicated empty state (separate from "no filter matches" empty state)
  - **5× Load (250)** — deterministically expanded 5× dataset with an overload bottleneck banner, compact density toggle, and progressive disclosure per section (`Show 25 more` / `Show all`) so 250 jobs stay fast and readable.

---

## Data & schema notes

No extra fields were added to `data/work-items.json` or `data/people-and-clients.json`. All derived triage fields (`overdue`, `dueToday`, `daysLate`, `court`: *On us / On client / Blocked*, team load, and client health) are computed client-side from `today`, `status`, `due`, `priority`, and `owners`.

## Run locally

```bash
python3 -m http.server 8000
# or: npx serve .
```

Open `http://localhost:8000`.

## Deployment

This is a static zero-build site and deploys directly to **GitHub Pages**, **Vercel**, or **Netlify** from the repo root. A GitHub Pages workflow (`.github/workflows/pages.yml`) is included so enabling **Settings → Pages → Source: GitHub Actions** publishes automatically.

## Note on AI tools

AI assistance was used for exploring the starter dataset counts, iterating on the CSS token system and layout code, and drafting documentation. All design decisions, triage hierarchy, state handling, and final review were validated against the real dataset and brief requirements.
