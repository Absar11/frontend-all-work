/* ==========================================================================
   Workspace · All work — Interactive Triage Engine
   Reads directly from data/work-items.json and data/people-and-clients.json
   Zero build step, vanilla ES module.
   ========================================================================== */

const STATUS_LABELS = {
  blocked: "Blocked",
  client_review: "Client review",
  in_progress: "In progress",
  todo: "To do",
  done: "Done",
};

const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
const STATUS_RISK_RANK = { blocked: 0, client_review: 1, in_progress: 2, todo: 3, done: 4 };

const SHOOT_TYPES = new Set(["Shoot Prep", "Script", "Storyboard"]);
const DELIVERY_TYPES = new Set(["Final Delivery"]);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const INITIAL_GROUP_LIMIT_OVERLOADED = 15;
const INITIAL_GROUP_LIMIT_NORMAL = 40;
const LOAD_MORE_STEP = 25;

// Application state
const state = {
  today: "2026-11-20",
  rawItems: [],
  people: [],
  peopleMap: new Map(),
  clientsMeta: [],
  overrides: new Map(), // id -> status override for current session
  dataset: "normal",    // "normal" | "empty" | "overloaded"
  scope: "all",         // "all" | "shoots" | "post" | "deliveries"
  view: "urgency",      // "urgency" | "client" | "owner" | "table"
  sort: "risk",         // "risk" | "due" | "priority" | "client" | "id"
  compact: false,
  showLoadPanel: true,
  filters: {
    search: "",
    client: "",
    owner: "",
    status: "",
    priority: "",
    type: "",
  },
  collapsedGroups: new Set(["done"]),
  expandedLimits: new Map(), // groupKey -> visible row limit
  selectedId: null,
};

// DOM references
const dom = {};

function cacheDom() {
  const ids = [
    "sidebar", "sidebar-backdrop", "sidebar-close", "menu-btn", "brand-home",
    "client-links", "sidebar-today", "sidebar-reset-edits",
    "topbar-crumb", "topbar-date", "theme-toggle",
    "page-eyebrow", "page-title", "subtitle", "toggle-load-btn", "toggle-load-label",
    "overload-banner", "overload-summary", "overload-focus-btn",
    "kpi-strip", "load-panel",
    "search-input", "filter-client", "filter-owner", "filter-status", "filter-priority", "filter-type",
    "active-filters", "sort-select", "density-toggle", "board",
    "drawer-backdrop", "detail-drawer", "drawer-id", "drawer-title", "drawer-body", "drawer-close",
    "nav-count-all", "nav-count-shoots", "nav-count-post", "nav-count-deliveries",
    "nav-count-attention", "nav-count-client-review", "nav-count-today", "nav-count-done",
  ];
  for (const id of ids) dom[id] = document.getElementById(id);
}

/* ---------- Date & Formatting Helpers ---------- */

function parseIsoUtc(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function diffDays(isoA, isoB) {
  return Math.round((parseIsoUtc(isoA) - parseIsoUtc(isoB)) / 86400000);
}

function shiftIsoDate(iso, deltaDays) {
  const d = new Date(parseIsoUtc(iso) + deltaDays * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDueShort(iso) {
  const [, month, day] = iso.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}`;
}

function formatDueFull(iso) {
  const d = new Date(parseIsoUtc(iso));
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

function formatRelative(item) {
  if (item.status === "done") return "Completed";
  const delta = diffDays(item.due, state.today);
  if (delta < 0) return `${Math.abs(delta)}d late`;
  if (delta === 0) return "Today";
  if (delta === 1) return "Tomorrow";
  return `In ${delta}d`;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function getScopeForType(type) {
  if (SHOOT_TYPES.has(type)) return "shoots";
  if (DELIVERY_TYPES.has(type)) return "deliveries";
  return "post";
}

function isOverdue(item) {
  return item.status !== "done" && item.due < state.today;
}

function isDueToday(item) {
  return item.status !== "done" && item.due === state.today;
}

function isAttention(item) {
  return item.status !== "done" && (isOverdue(item) || item.status === "blocked");
}

function getEffectiveStatus(item) {
  return state.overrides.get(item.id) || item.status;
}

/* ---------- Dataset Generation (Normal / Empty / 5x Overloaded) ---------- */

function buildDatasetItems() {
  if (state.dataset === "empty") return [];

  let base = state.rawItems;
  if (state.dataset === "overloaded") {
    const cycles = [
      { label: "Cycle 2", offset: 2 },
      { label: "Cycle 3", offset: -3 },
      { label: "Cycle 4", offset: 5 },
      { label: "Cycle 5", offset: -1 },
    ];
    const extra = [];
    let nextNum = 151;
    for (let c = 0; c < cycles.length; c++) {
      const cycle = cycles[c];
      for (let i = 0; i < state.rawItems.length; i++) {
        const src = state.rawItems[i];
        const statusPool = ["todo", "in_progress", "client_review", "blocked", "done"];
        // Deterministic mild variation so overload feels like a real 250-job backlog
        const keepStatus = (i + c) % 5 !== 0;
        const status = keepStatus ? src.status : statusPool[(i + c * 2) % statusPool.length];
        const dueShift = ((i * 3 + c * 2) % 7) - 3 + cycle.offset;
        extra.push({
          ...src,
          id: `WRD-${nextNum++}`,
          title: `${src.title} (${cycle.label})`,
          status,
          due: shiftIsoDate(src.due, dueShift),
          priority: (i + c) % 11 === 0 ? "urgent" : src.priority,
        });
      }
    }
    base = [...state.rawItems, ...extra];
  }

  return base.map((item) => {
    const status = getEffectiveStatus(item);
    return status === item.status ? item : { ...item, status };
  });
}

/* ---------- Filtering & Sorting ---------- */

function matchesStatusFilter(item, statusFilter) {
  if (!statusFilter) return true;
  if (statusFilter === "attention") return isAttention(item);
  if (statusFilter === "overdue") return isOverdue(item);
  if (statusFilter === "today") return isDueToday(item);
  if (statusFilter === "active") return item.status !== "done";
  return item.status === statusFilter;
}

function getScopedItems(allItems) {
  if (state.scope === "all") return allItems;
  return allItems.filter((i) => getScopeForType(i.type) === state.scope);
}

function applyFilters(items) {
  const { search, client, owner, status, priority, type } = state.filters;
  const q = search.trim().toLowerCase();

  return items.filter((item) => {
    if (client && item.client !== client) return false;
    if (owner && !item.owners.includes(owner)) return false;
    if (priority && item.priority !== priority) return false;
    if (type && item.type !== type) return false;
    if (!matchesStatusFilter(item, status)) return false;

    if (q) {
      const ownerNames = item.owners
        .map((code) => `${code} ${state.peopleMap.get(code)?.name || ""}`)
        .join(" ");
      const hay = `${item.id} ${item.title} ${item.client} ${item.brand} ${item.type} ${item.status} ${item.priority} ${ownerNames}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function compareItems(a, b) {
  if (state.sort === "due") {
    return a.due.localeCompare(b.due) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.id.localeCompare(b.id);
  }
  if (state.sort === "priority") {
    return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.due.localeCompare(b.due) || a.id.localeCompare(b.id);
  }
  if (state.sort === "client") {
    return a.client.localeCompare(b.client) || a.due.localeCompare(b.due) || a.id.localeCompare(b.id);
  }
  if (state.sort === "id") {
    return a.id.localeCompare(b.id, undefined, { numeric: true });
  }

  // Default "risk": overdue+blocked -> overdue (oldest first) -> blocked -> due today -> urgent -> due date
  const score = (x) => {
    if (x.status === "done") return 50;
    const late = isOverdue(x);
    if (late && x.status === "blocked") return 0;
    if (late && x.status !== "client_review") return 1;
    if (late && x.status === "client_review") return 2;
    if (x.status === "blocked") return 3;
    if (isDueToday(x)) return 4;
    if (x.status === "client_review") return 5;
    return 6;
  };
  return (
    score(a) - score(b) ||
    a.due.localeCompare(b.due) ||
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
    STATUS_RISK_RANK[a.status] - STATUS_RISK_RANK[b.status] ||
    a.id.localeCompare(b.id, undefined, { numeric: true })
  );
}

/* ---------- Summary Metrics ---------- */

function computeStats(items) {
  const active = items.filter((i) => i.status !== "done");
  const done = items.filter((i) => i.status === "done");
  const overdue = active.filter(isOverdue);
  const overdueBlocked = overdue.filter((i) => i.status === "blocked");
  const overdueClient = overdue.filter((i) => i.status === "client_review");
  const overdueUs = overdue.filter((i) => i.status !== "client_review" && i.status !== "blocked");
  const blocked = active.filter((i) => i.status === "blocked");
  const dueToday = active.filter(isDueToday);
  const clientReview = active.filter((i) => i.status === "client_review");
  const clientReviewUrgent = clientReview.filter((i) => i.priority === "urgent");
  const attention = active.filter(isAttention);

  return {
    total: items.length,
    active,
    done,
    overdue,
    overdueBlocked,
    overdueClient,
    overdueUs,
    blocked,
    dueToday,
    clientReview,
    clientReviewUrgent,
    attention,
  };
}

/* ---------- Rendering: Sidebar & Header ---------- */

function renderSidebar(allItems) {
  const stats = computeStats(allItems);
  dom["nav-count-all"].textContent = stats.active.length;
  dom["nav-count-shoots"].textContent = allItems.filter((i) => i.status !== "done" && getScopeForType(i.type) === "shoots").length;
  dom["nav-count-post"].textContent = allItems.filter((i) => i.status !== "done" && getScopeForType(i.type) === "post").length;
  dom["nav-count-deliveries"].textContent = allItems.filter((i) => i.status !== "done" && getScopeForType(i.type) === "deliveries").length;

  dom["nav-count-attention"].textContent = stats.attention.length;
  dom["nav-count-client-review"].textContent = stats.clientReview.length;
  dom["nav-count-today"].textContent = stats.dueToday.length;
  dom["nav-count-done"].textContent = stats.done.length;

  // Highlight active scope / quick queue
  document.querySelectorAll(".sidebar-nav [data-scope]").forEach((el) => {
    const active = el.dataset.scope === state.scope && !state.filters.status && !state.filters.client;
    el.classList.toggle("is-active", active);
  });
  document.querySelectorAll(".sidebar-nav [data-quick]").forEach((el) => {
    el.classList.toggle("is-active", state.filters.status === el.dataset.quick);
  });

  // Clients list with overdue indicators
  const clients = state.clientsMeta.length
    ? state.clientsMeta.map((c) => c.name)
    : [...new Set(allItems.map((i) => i.client))];

  dom["client-links"].innerHTML = clients.map((name) => {
    const cItems = allItems.filter((i) => i.client === name && i.status !== "done");
    const lateCount = cItems.filter(isOverdue).length;
    const isActive = state.filters.client === name;
    return `
      <button class="nav-link ${isActive ? "is-active" : ""}" type="button" data-client="${escapeHtml(name)}">
        <span class="nav-link-label">${escapeHtml(name)}</span>
        ${lateCount > 0 ? `<span class="client-late-pill" title="${lateCount} overdue">${lateCount}!</span>` : ""}
        <span class="nav-count">${cItems.length}</span>
      </button>`;
  }).join("");

  dom["sidebar-today"].textContent = formatDueFull(state.today);
  dom["topbar-date"].textContent = formatDueFull(state.today);

  const editCount = state.overrides.size;
  dom["sidebar-reset-edits"].hidden = editCount === 0;
  if (editCount > 0) {
    dom["sidebar-reset-edits"].textContent = `Reset ${editCount} session ${editCount === 1 ? "edit" : "edits"}`;
  }
}

function renderHeader(scopedItems) {
  const stats = computeStats(scopedItems);
  const scopeTitles = {
    all: "All work",
    shoots: "Shoots & Pre-production",
    post: "Post-production",
    deliveries: "Final deliveries",
  };
  const title = state.filters.client || scopeTitles[state.scope] || "All work";
  dom["page-title"].textContent = title;
  dom["page-eyebrow"].textContent = state.filters.client ? "Client workspace" : "10:00 AM Triage";
  dom["topbar-crumb"].innerHTML = `Production / <strong>${escapeHtml(title)}</strong>`;

  if (state.dataset === "empty") {
    dom["subtitle"].textContent = "No jobs in this dataset.";
  } else {
    const parts = [];
    if (stats.overdue.length) parts.push(`<strong class="hl-danger">${stats.overdue.length} overdue</strong>`);
    if (stats.blocked.length) parts.push(`<strong class="hl-danger">${stats.blocked.length} blocked</strong>`);
    if (stats.dueToday.length) parts.push(`<strong class="hl-today">${stats.dueToday.length} due today</strong>`);
    if (stats.clientReview.length) parts.push(`<strong class="hl-client">${stats.clientReview.length} waiting on client</strong>`);
    const summaryPrefix = parts.length ? `${parts.join(" · ")} — ` : "All caught up — ";
    const clientCount = new Set(scopedItems.map((i) => i.client)).size;
    dom["subtitle"].innerHTML = `${summaryPrefix}${stats.active.length} active, ${stats.done.length} done across ${clientCount} ${clientCount === 1 ? "client" : "clients"}`;
  }

  // Overload banner
  const showOverload = state.dataset === "overloaded" && scopedItems.length > 0;
  dom["overload-banner"].hidden = !showOverload;
  if (showOverload) {
    // Identify busiest owner
    let topOwner = { name: "—", count: 0 };
    for (const p of state.people) {
      const c = stats.overdue.filter((i) => i.owners.includes(p.initials)).length;
      if (c > topOwner.count) topOwner = { name: p.name, count: c };
    }
    dom["overload-summary"].textContent =
      `Showing ${scopedItems.length} jobs (${stats.overdue.length} late, ${stats.blocked.length} blocked). Biggest bottleneck: ${topOwner.name} (${topOwner.count} overdue). Sections auto-cap rows to stay scannable.`;
  }
}

/* ---------- Rendering: KPI Strip (Q1 & Q2) ---------- */

function renderKpiStrip(scopedItems) {
  const stats = computeStats(scopedItems);
  const activeStatus = state.filters.status;

  const cards = [
    {
      key: "overdue",
      tone: "tone-danger",
      label: "Overdue",
      value: stats.overdue.length,
      sub: stats.overdue.length
        ? `${stats.overdueUs.length} on us · ${stats.overdueClient.length} client · ${stats.overdueBlocked.length} blocked`
        : "Nothing past due",
    },
    {
      key: "blocked",
      tone: "tone-blocked",
      label: "Blocked",
      value: stats.blocked.length,
      sub: stats.overdueBlocked.length
        ? `${stats.overdueBlocked.length} already overdue`
        : "No blockers right now",
    },
    {
      key: "today",
      tone: "tone-today",
      label: "Due today",
      value: stats.dueToday.length,
      sub: formatDueShort(state.today),
    },
    {
      key: "client_review",
      tone: "tone-client",
      label: "Waiting on client",
      value: stats.clientReview.length,
      sub: stats.clientReview.length
        ? `${stats.overdueClient.length} overdue · ${stats.clientReviewUrgent.length} urgent`
        : "Clear with clients",
    },
    {
      key: "active",
      tone: "tone-neutral",
      label: "Active work",
      value: stats.active.length,
      sub: `${stats.done.length} completed collapsed`,
    },
  ];

  dom["kpi-strip"].innerHTML = cards.map((c) => `
    <button type="button" class="kpi-card ${c.tone} ${activeStatus === c.key ? "is-selected" : ""}" data-kpi="${c.key}">
      <span class="kpi-label">${escapeHtml(c.label)}</span>
      <span class="kpi-value">${c.value}</span>
      <span class="kpi-sub">${escapeHtml(c.sub)}</span>
    </button>
  `).join("");
}

/* ---------- Rendering: Team & Client Load Strip (Q3) ---------- */

function renderLoadPanel(scopedItems) {
  dom["load-panel"].hidden = !state.showLoadPanel || scopedItems.length === 0;
  dom["toggle-load-label"].textContent = state.showLoadPanel ? "Hide team load" : "Show team load";
  dom["toggle-load-btn"].setAttribute("aria-expanded", String(state.showLoadPanel));
  if (dom["load-panel"].hidden) return;

  const active = scopedItems.filter((i) => i.status !== "done");

  const makeBuckets = (arr) => {
    const risk = arr.filter((i) => isOverdue(i) || i.status === "blocked").length;
    const client = arr.filter((i) => !isOverdue(i) && i.status === "client_review").length;
    const progress = arr.filter((i) => !isOverdue(i) && i.status === "in_progress").length;
    const todo = Math.max(0, arr.length - risk - client - progress);
    return { total: arr.length, risk, client, progress, todo };
  };

  // Team rows
  const teamStats = state.people.map((person) => {
    const mine = active.filter((i) => i.owners.includes(person.initials));
    return { person, ...makeBuckets(mine) };
  }).sort((a, b) => b.risk - a.risk || b.total - a.total);
  const maxTeam = Math.max(1, ...teamStats.map((t) => t.total));

  // Client rows
  const clientNames = state.clientsMeta.length
    ? state.clientsMeta.map((c) => c.name)
    : [...new Set(scopedItems.map((i) => i.client))];
  const clientStats = clientNames.map((name) => {
    const mine = active.filter((i) => i.client === name);
    return { name, ...makeBuckets(mine) };
  }).sort((a, b) => b.risk - a.risk || b.client - a.client || b.total - a.total);
  const maxClient = Math.max(1, ...clientStats.map((c) => c.total));

  const renderBar = (b, max) => `
    <span class="load-bar-track" aria-hidden="true">
      <span class="load-seg sw-danger" style="width:${(b.risk / max) * 100}%"></span>
      <span class="load-seg sw-client" style="width:${(b.client / max) * 100}%"></span>
      <span class="load-seg sw-progress" style="width:${(b.progress / max) * 100}%"></span>
      <span class="load-seg sw-todo" style="width:${(b.todo / max) * 100}%"></span>
    </span>`;

  dom["load-panel"].innerHTML = `
    <div class="load-card">
      <div class="load-card-head">
        <h2>Team load &amp; bottlenecks</h2>
        <div class="load-legend">
          <span class="legend-item"><span class="legend-swatch sw-danger"></span>Late/Blocked</span>
          <span class="legend-item"><span class="legend-swatch sw-client"></span>Client</span>
          <span class="legend-item"><span class="legend-swatch sw-progress"></span>Active</span>
        </div>
      </div>
      <div class="load-list">
        ${teamStats.map((t) => `
          <button type="button" class="load-row ${state.filters.owner === t.person.initials ? "is-selected" : ""}" data-owner-filter="${escapeHtml(t.person.initials)}" title="${escapeHtml(t.person.name)} — ${escapeHtml(t.person.role)}">
            <span class="load-name">${escapeHtml(t.person.name)}<small>${escapeHtml(t.person.initials)}</small></span>
            ${renderBar(t, maxTeam)}
            <span class="load-meta">
              ${t.risk > 0 ? `<span class="load-risk">${t.risk} risk</span>` : ""}
              <span>${t.total}</span>
            </span>
          </button>
        `).join("")}
      </div>
    </div>

    <div class="load-card">
      <div class="load-card-head">
        <h2>By client</h2>
        <span class="load-legend">Click to isolate</span>
      </div>
      <div class="load-list">
        ${clientStats.map((c) => `
          <button type="button" class="load-row ${state.filters.client === c.name ? "is-selected" : ""}" data-client-filter="${escapeHtml(c.name)}">
            <span class="load-name">${escapeHtml(c.name)}</span>
            ${renderBar(c, maxClient)}
            <span class="load-meta">
              ${c.risk > 0 ? `<span class="load-risk">${c.risk} risk</span>` : ""}
              ${c.client > 0 ? `<span class="load-client-tag">${c.client} rev</span>` : ""}
              <span>${c.total}</span>
            </span>
          </button>
        `).join("")}
      </div>
    </div>
  `;
}

/* ---------- Rendering: Active Filters & Controls ---------- */

function renderFilterOptions(allItems) {
  const prevClient = state.filters.client;
  const prevOwner = state.filters.owner;
  const prevType = state.filters.type;

  const clients = state.clientsMeta.length
    ? state.clientsMeta.map((c) => c.name)
    : [...new Set(allItems.map((i) => i.client))].sort();

  const types = [...new Set(allItems.map((i) => i.type))].sort();

  dom["filter-client"].innerHTML = `<option value="">All clients</option>` +
    clients.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  dom["filter-client"].value = prevClient;

  dom["filter-owner"].innerHTML = `<option value="">All owners</option>` +
    state.people.map((p) => `<option value="${escapeHtml(p.initials)}">${escapeHtml(p.name)} (${escapeHtml(p.initials)})</option>`).join("");
  dom["filter-owner"].value = prevOwner;

  dom["filter-type"].innerHTML = `<option value="">Any type</option>` +
    types.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");
  dom["filter-type"].value = prevType;

  dom["filter-status"].value = state.filters.status;
  dom["filter-priority"].value = state.filters.priority;
  dom["sort-select"].value = state.sort;
  dom["density-toggle"].classList.toggle("is-active", state.compact);
  dom["density-toggle"].textContent = state.compact ? "Comfortable" : "Compact";

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.view === state.view);
  });
  document.querySelectorAll("[data-dataset]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.dataset === state.dataset);
  });
}

function renderActiveFilters(filteredCount, scopedCount) {
  const chips = [];
  if (state.scope !== "all") chips.push({ label: `Scope: ${state.scope}`, clear: () => { state.scope = "all"; } });
  if (state.filters.client) chips.push({ label: `Client: ${state.filters.client}`, clear: () => { state.filters.client = ""; } });
  if (state.filters.owner) {
    const name = state.peopleMap.get(state.filters.owner)?.name || state.filters.owner;
    chips.push({ label: `Owner: ${name}`, clear: () => { state.filters.owner = ""; } });
  }
  if (state.filters.status) {
    const labels = {
      attention: "Needs attention",
      overdue: "Overdue",
      today: "Due today",
      active: "Active only",
      ...STATUS_LABELS,
    };
    chips.push({ label: `Status: ${labels[state.filters.status] || state.filters.status}`, clear: () => { state.filters.status = ""; } });
  }
  if (state.filters.priority) chips.push({ label: `Priority: ${state.filters.priority}`, clear: () => { state.filters.priority = ""; } });
  if (state.filters.type) chips.push({ label: `Type: ${state.filters.type}`, clear: () => { state.filters.type = ""; } });
  if (state.filters.search.trim()) chips.push({ label: `"${state.filters.search.trim()}"`, clear: () => { state.filters.search = ""; dom["search-input"].value = ""; } });

  const countText = `Showing <strong>${filteredCount}</strong> of ${scopedCount}`;
  if (!chips.length) {
    dom["active-filters"].innerHTML = `<span>${countText} jobs</span>`;
    return;
  }

  dom["active-filters"].innerHTML = `
    <span>${countText}:</span>
    ${chips.map((c, idx) => `
      <span class="filter-chip">${escapeHtml(c.label)}<button type="button" data-clear-chip="${idx}" aria-label="Remove filter ${escapeHtml(c.label)}">×</button></span>
    `).join("")}
    <button type="button" class="btn-subtle btn-xs" id="clear-all-filters">Clear all</button>
  `;

  dom["active-filters"].querySelectorAll("[data-clear-chip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      chips[Number(btn.dataset.clearChip)].clear();
      render();
    });
  });
  const clearAll = document.getElementById("clear-all-filters");
  if (clearAll) clearAll.addEventListener("click", resetFilters);
}

/* ---------- Rendering: Rows, Groups & Table ---------- */

function renderStatusBadge(status) {
  return `<span class="status-badge ${escapeHtml(status)}"><span class="shape" aria-hidden="true"></span>${escapeHtml(STATUS_LABELS[status])}</span>`;
}

function renderCourtTag(item) {
  if (item.status === "done") return "";
  if (item.status === "client_review") {
    return `<span class="court-tag court-client">On client</span>`;
  }
  if (isOverdue(item) || item.status === "blocked") {
    return `<span class="court-tag court-us">${item.status === "blocked" ? "Blocked" : "On us"}</span>`;
  }
  return "";
}

function renderItemRow(item) {
  const overdue = isOverdue(item);
  const dueToday = isDueToday(item);
  const done = item.status === "done";
  const showBrand = item.brand && item.brand !== item.client;

  return `
    <button type="button" class="item-row ${overdue ? "is-overdue" : ""} ${done ? "is-done" : ""}" data-open-id="${escapeHtml(item.id)}">
      <div class="item-primary">
        <span class="item-title">${escapeHtml(item.title)}</span>
        <span class="item-sub">
          <span class="item-id">${escapeHtml(item.id)}</span>
          <span class="mobile-client">${escapeHtml(item.client)} ·</span>
          <span>${escapeHtml(item.type)}</span>
          ${renderCourtTag(item)}
        </span>
      </div>

      <div class="item-client">
        <span class="client-name">${escapeHtml(item.client)}</span>
        ${showBrand ? `<span class="brand-sub">${escapeHtml(item.brand)}</span>` : ""}
      </div>

      <div class="status-col">${renderStatusBadge(item.status)}</div>

      <div class="priority-col">
        <span class="priority-tag ${escapeHtml(item.priority)}">${escapeHtml(item.priority)}</span>
      </div>

      <div class="owners-cell">
        ${item.owners.map((code) => {
          const person = state.peopleMap.get(code);
          const tip = person ? `${person.name} (${person.role})` : code;
          return `<span class="avatar-chip" title="${escapeHtml(tip)}">${escapeHtml(code)}</span>`;
        }).join("")}
      </div>

      <div class="due-cell ${overdue ? "is-overdue" : dueToday ? "is-today" : ""}">
        <span class="due-date">${formatDueShort(item.due)}</span>
        <span class="due-rel">${formatRelative(item)}</span>
      </div>
    </button>`;
}

function buildGroups(items) {
  if (state.view === "client") {
    const map = new Map();
    for (const item of items) {
      if (!map.has(item.client)) map.set(item.client, []);
      map.get(item.client).push(item);
    }
    return [...map.entries()]
      .sort((a, b) => {
        const ra = a[1].filter(isAttention).length;
        const rb = b[1].filter(isAttention).length;
        return rb - ra || a[0].localeCompare(b[0]);
      })
      .map(([client, list]) => {
        const late = list.filter(isOverdue).length;
        const blk = list.filter((i) => i.status === "blocked").length;
        const rev = list.filter((i) => i.status !== "done" && i.status === "client_review").length;
        const desc = [late && `${late} late`, blk && `${blk} blocked`, rev && `${rev} client review`].filter(Boolean).join(" · ") || "On schedule";
        return {
          key: `client:${client}`,
          title: client,
          desc,
          tone: late || blk ? "tone-danger" : rev ? "tone-client" : "",
          items: list.sort(compareItems),
        };
      });
  }

  if (state.view === "owner") {
    const map = new Map();
    for (const p of state.people) map.set(p.initials, []);
    for (const item of items) {
      for (const code of item.owners) {
        if (!map.has(code)) map.set(code, []);
        map.get(code).push(item);
      }
    }
    return [...map.entries()]
      .filter(([, list]) => list.length > 0)
      .sort((a, b) => {
        const ra = a[1].filter((i) => i.status !== "done" && isAttention(i)).length;
        const rb = b[1].filter((i) => i.status !== "done" && isAttention(i)).length;
        return rb - ra || b[1].length - a[1].length;
      })
      .map(([code, list]) => {
        const person = state.peopleMap.get(code);
        const late = list.filter(isOverdue).length;
        const active = list.filter((i) => i.status !== "done").length;
        return {
          key: `owner:${code}`,
          title: person ? person.name : code,
          desc: `${person ? person.role + " · " : ""}${active} active${late ? ` · ${late} late` : ""}`,
          tone: late ? "tone-danger" : "",
          items: list.sort(compareItems),
        };
      });
  }

  // Default: "urgency" triage groups
  const buckets = [
    { key: "attention", title: "Needs attention now", desc: "Overdue & blocked — oldest first", tone: "tone-danger", items: [] },
    { key: "today", title: "Due today", desc: formatDueFull(state.today), tone: "tone-today", items: [] },
    { key: "client", title: "Waiting on client", desc: "Follow up to keep moving", tone: "tone-client", items: [] },
    { key: "upcoming", title: "Coming up", desc: "Scheduled internal work", tone: "", items: [] },
    { key: "done", title: "Completed", desc: "Collapsed by default to keep focus", tone: "tone-done", items: [] },
  ];

  for (const item of items) {
    if (item.status === "done") buckets[4].items.push(item);
    else if (isOverdue(item) || item.status === "blocked") buckets[0].items.push(item);
    else if (isDueToday(item)) buckets[1].items.push(item);
    else if (item.status === "client_review") buckets[2].items.push(item);
    else buckets[3].items.push(item);
  }

  return buckets
    .filter((b) => b.items.length > 0)
    .map((b) => ({ ...b, items: b.items.sort(compareItems) }));
}

function renderGroupedBoard(items) {
  const groups = buildGroups(items);
  const defaultLimit = state.dataset === "overloaded" ? INITIAL_GROUP_LIMIT_OVERLOADED : INITIAL_GROUP_LIMIT_NORMAL;

  // Auto-expand Completed if user explicitly filters to done
  const forceExpandDone = state.filters.status === "done";

  dom["board"].innerHTML = groups.map((g) => {
    const isCollapsed = g.key === "done"
      ? !forceExpandDone && state.collapsedGroups.has("done")
      : state.collapsedGroups.has(g.key);

    const limit = state.expandedLimits.get(g.key) || defaultLimit;
    const visible = g.items.slice(0, limit);
    const remaining = g.items.length - visible.length;

    return `
      <section class="group-section ${g.tone} ${isCollapsed ? "is-collapsed" : ""} ${state.compact ? "is-compact" : ""}" data-group="${escapeHtml(g.key)}">
        <button type="button" class="group-header" data-toggle-group="${escapeHtml(g.key)}" aria-expanded="${!isCollapsed}">
          <span class="group-caret" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
          </span>
          <span class="group-title">${escapeHtml(g.title)}</span>
          <span class="group-count">${g.items.length}</span>
          <span class="group-desc">${escapeHtml(g.desc)}</span>
        </button>
        <div class="group-body">
          ${visible.map(renderItemRow).join("")}
          ${remaining > 0 ? `
            <div class="group-more">
              <span>Showing ${visible.length} of ${g.items.length} items</span>
              <div class="group-more-actions">
                <button type="button" class="btn-subtle btn-xs" data-more-group="${escapeHtml(g.key)}" data-more-amount="${LOAD_MORE_STEP}">Show ${Math.min(LOAD_MORE_STEP, remaining)} more</button>
                <button type="button" class="btn-subtle btn-xs" data-all-group="${escapeHtml(g.key)}" data-total="${g.items.length}">Show all ${g.items.length}</button>
              </div>
            </div>
          ` : ""}
        </div>
      </section>
    `;
  }).join("");
}

function renderTableBoard(items) {
  const sorted = [...items].sort(compareItems);
  const limit = state.expandedLimits.get("table") || (state.dataset === "overloaded" ? 40 : 120);
  const visible = sorted.slice(0, limit);
  const remaining = sorted.length - visible.length;

  dom["board"].innerHTML = `
    <div class="table-wrap ${state.compact ? "is-compact" : ""}">
      <table class="work-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Title</th>
            <th>Client / Brand</th>
            <th>Type</th>
            <th>Status</th>
            <th>Priority</th>
            <th>Owners</th>
            <th class="num">Due</th>
          </tr>
        </thead>
        <tbody>
          ${visible.map((item) => {
            const overdue = isOverdue(item);
            const done = item.status === "done";
            return `
              <tr class="${overdue ? "is-overdue" : ""} ${done ? "is-done" : ""}" data-open-id="${escapeHtml(item.id)}">
                <td class="item-id">${escapeHtml(item.id)}</td>
                <td class="title-cell"><strong>${escapeHtml(item.title)}</strong></td>
                <td>${escapeHtml(item.client)}${item.brand !== item.client ? `<br><span class="brand-sub">${escapeHtml(item.brand)}</span>` : ""}</td>
                <td>${escapeHtml(item.type)}</td>
                <td>${renderStatusBadge(item.status)}</td>
                <td><span class="priority-tag ${escapeHtml(item.priority)}">${escapeHtml(item.priority)}</span></td>
                <td>${item.owners.map((c) => `<span class="avatar-chip" title="${escapeHtml(state.peopleMap.get(c)?.name || c)}">${escapeHtml(c)}</span>`).join(" ")}</td>
                <td class="num"><span class="due-date" style="${overdue ? "color:var(--danger)" : ""}">${formatDueShort(item.due)}</span><br><span class="due-rel" style="${overdue ? "color:var(--danger)" : ""}">${formatRelative(item)}</span></td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>
      ${remaining > 0 ? `
        <div class="group-more">
          <span>Showing ${visible.length} of ${sorted.length} rows</span>
          <div class="group-more-actions">
            <button type="button" class="btn-subtle btn-xs" data-more-group="table" data-more-amount="50">Show 50 more</button>
            <button type="button" class="btn-subtle btn-xs" data-all-group="table" data-total="${sorted.length}">Show all ${sorted.length}</button>
          </div>
        </div>
      ` : ""}
    </div>
  `;
}

function renderEmptyState(isTrueEmpty) {
  if (isTrueEmpty) {
    dom["board"].innerHTML = `
      <div class="empty-state">
        <div class="empty-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></svg>
        </div>
        <h3>No work items yet</h3>
        <p>There are no jobs in the current dataset. When projects are added, overdue, blocked, and client-review work will surface automatically at the top.</p>
        <div class="empty-actions">
          <button type="button" class="btn-primary" id="empty-load-normal">Load normal dataset (50)</button>
          <button type="button" class="btn-subtle" id="empty-load-overload">Test 5× overload (250)</button>
        </div>
      </div>`;
    document.getElementById("empty-load-normal")?.addEventListener("click", () => setDataset("normal"));
    document.getElementById("empty-load-overload")?.addEventListener("click", () => setDataset("overloaded"));
    return;
  }

  dom["board"].innerHTML = `
    <div class="empty-state">
      <div class="empty-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
      </div>
      <h3>Nothing matches these filters</h3>
      <p>Try clearing one of your active filters or widening the search term to see matching work items.</p>
      <div class="empty-actions">
        <button type="button" class="btn-primary" id="empty-reset-filters">Reset all filters</button>
      </div>
    </div>`;
  document.getElementById("empty-reset-filters")?.addEventListener("click", resetFilters);
}

/* ---------- Detail Drawer (zero dropped information) ---------- */

function openDrawer(itemId) {
  const allItems = buildDatasetItems();
  const item = allItems.find((i) => i.id === itemId);
  if (!item) return;

  state.selectedId = itemId;
  const overdue = isOverdue(item);
  const dueToday = isDueToday(item);
  const rel = formatRelative(item);

  dom["drawer-id"].textContent = `${item.id} · ${item.type}`;
  dom["drawer-title"].textContent = item.title;

  let calloutHtml = "";
  if (item.status === "blocked" && overdue) {
    calloutHtml = `<div class="drawer-alert is-danger"><strong>Blocked &amp; ${escapeHtml(rel)}</strong> — Needs immediate unblocking before it slips further.</div>`;
  } else if (item.status === "blocked") {
    calloutHtml = `<div class="drawer-alert is-danger"><strong>Blocked</strong> — This deliverable cannot progress until its blocker is resolved.</div>`;
  } else if (item.status === "client_review" && overdue) {
    calloutHtml = `<div class="drawer-alert is-client"><strong>Waiting on client (${escapeHtml(rel)})</strong> — Past due because feedback hasn't come back yet. Follow up with ${escapeHtml(item.client)}.</div>`;
  } else if (item.status === "client_review") {
    calloutHtml = `<div class="drawer-alert is-client"><strong>Waiting on client</strong> — Ball is in ${escapeHtml(item.client)}'s court.</div>`;
  } else if (overdue) {
    calloutHtml = `<div class="drawer-alert is-danger"><strong>Overdue on our team (${escapeHtml(rel)})</strong> — Reassign or update schedule today.</div>`;
  } else if (dueToday) {
    calloutHtml = `<div class="drawer-alert is-today"><strong>Due today</strong> — Check in with the owners to confirm delivery before end of day.</div>`;
  }

  const ownersHtml = item.owners.map((code) => {
    const p = state.peopleMap.get(code) || { initials: code, name: code, role: "Team member" };
    return `
      <div class="owner-card">
        <span class="avatar-chip">${escapeHtml(p.initials)}</span>
        <div class="owner-card-info">
          <div class="owner-card-name">${escapeHtml(p.name)}</div>
          <div class="owner-card-role">${escapeHtml(p.role)}</div>
        </div>
        <button type="button" class="btn-subtle btn-xs" data-drawer-owner="${escapeHtml(p.initials)}">View work</button>
      </div>`;
  }).join("");

  const statuses = ["todo", "in_progress", "client_review", "blocked", "done"];

  dom["drawer-body"].innerHTML = `
    ${calloutHtml}

    <div class="drawer-grid">
      <div class="meta-box">
        <div class="meta-label">Status</div>
        <div class="meta-value">${renderStatusBadge(item.status)}</div>
      </div>
      <div class="meta-box">
        <div class="meta-label">Priority</div>
        <div class="meta-value"><span class="priority-tag ${escapeHtml(item.priority)}">${escapeHtml(item.priority)}</span></div>
      </div>
      <div class="meta-box">
        <div class="meta-label">Client &amp; Brand</div>
        <div class="meta-value">${escapeHtml(item.client)}</div>
        <div class="brand-sub">${escapeHtml(item.brand)}</div>
      </div>
      <div class="meta-box">
        <div class="meta-label">Due date</div>
        <div class="meta-value" style="${overdue ? "color:var(--danger)" : dueToday ? "color:var(--today)" : ""}">${formatDueFull(item.due)}</div>
        <div class="brand-sub">${escapeHtml(rel)}</div>
      </div>
    </div>

    <div class="drawer-section">
      <h3>Assigned owners</h3>
      <div class="owner-cards">${ownersHtml}</div>
    </div>

    <div class="drawer-section">
      <h3>Quick status update</h3>
      <div class="status-edit-row">
        ${statuses.map((st) => `
          <button type="button" class="btn-subtle btn-xs ${item.status === st ? "is-active" : ""}" data-set-status="${st}">
            ${STATUS_LABELS[st]}
          </button>
        `).join("")}
      </div>
      <p class="status-edit-note">Updates live in this session so you can test re-bucketing (e.g., unblock or complete a job).</p>
    </div>

    <div class="drawer-section">
      <h3>Jump to related</h3>
      <div class="drawer-actions">
        <button type="button" class="btn-subtle" data-drawer-client="${escapeHtml(item.client)}">All ${escapeHtml(item.client)} jobs</button>
        <button type="button" class="btn-subtle" data-drawer-type="${escapeHtml(item.type)}">All ${escapeHtml(item.type)} jobs</button>
      </div>
    </div>
  `;

  dom["drawer-backdrop"].hidden = false;
  dom["detail-drawer"].hidden = false;

  dom["drawer-body"].querySelectorAll("[data-set-status]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.setStatus;
      const original = state.rawItems.find((r) => r.id === item.id);
      if (original && original.status === next) state.overrides.delete(item.id);
      else state.overrides.set(item.id, next);
      render();
      openDrawer(item.id);
    });
  });

  dom["drawer-body"].querySelectorAll("[data-drawer-owner]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.owner = btn.dataset.drawerOwner;
      closeDrawer();
      render();
    });
  });

  dom["drawer-body"].querySelector("[data-drawer-client]")?.addEventListener("click", (e) => {
    state.filters.client = e.currentTarget.dataset.drawerClient;
    state.scope = "all";
    closeDrawer();
    render();
  });

  dom["drawer-body"].querySelector("[data-drawer-type]")?.addEventListener("click", (e) => {
    state.filters.type = e.currentTarget.dataset.drawerType;
    closeDrawer();
    render();
  });
}

function closeDrawer() {
  state.selectedId = null;
  dom["drawer-backdrop"].hidden = true;
  dom["detail-drawer"].hidden = true;
}

/* ---------- Actions ---------- */

function resetFilters() {
  state.scope = "all";
  state.filters = { search: "", client: "", owner: "", status: "", priority: "", type: "" };
  dom["search-input"].value = "";
  render();
}

function setDataset(next) {
  state.dataset = next;
  state.expandedLimits.clear();
  if (next === "empty") closeDrawer();
  render();
}

function setMobileSidebar(open) {
  dom["sidebar"].classList.toggle("is-open", open);
  dom["sidebar-backdrop"].classList.toggle("is-open", open);
  dom["menu-btn"].setAttribute("aria-expanded", String(open));
}

function initTheme() {
  const saved = localStorage.getItem("wyrd-p1-theme");
  const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = saved || (prefersDark ? "dark" : "light");
  document.documentElement.setAttribute("data-theme", theme);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("wyrd-p1-theme", next);
}

/* ---------- Main Render Loop ---------- */

function render() {
  const allItems = buildDatasetItems();
  const scopedItems = getScopedItems(allItems);
  const filteredItems = applyFilters(scopedItems);

  renderSidebar(allItems);
  renderHeader(scopedItems);
  renderKpiStrip(scopedItems);
  renderLoadPanel(scopedItems);
  renderFilterOptions(allItems);
  renderActiveFilters(filteredItems.length, scopedItems.length);

  if (allItems.length === 0) {
    renderEmptyState(true);
  } else if (filteredItems.length === 0) {
    renderEmptyState(false);
  } else if (state.view === "table") {
    renderTableBoard(filteredItems);
  } else {
    renderGroupedBoard(filteredItems);
  }
}

/* ---------- Event Binding ---------- */

function bindEvents() {
  // Theme toggle
  dom["theme-toggle"].addEventListener("click", toggleTheme);

  // Mobile sidebar
  dom["menu-btn"].addEventListener("click", () => setMobileSidebar(true));
  dom["sidebar-close"].addEventListener("click", () => setMobileSidebar(false));
  dom["sidebar-backdrop"].addEventListener("click", () => setMobileSidebar(false));

  // Brand resets everything
  dom["brand-home"].addEventListener("click", (e) => {
    e.preventDefault();
    resetFilters();
    setMobileSidebar(false);
  });

  // Reset session edits
  dom["sidebar-reset-edits"].addEventListener("click", () => {
    state.overrides.clear();
    render();
  });

  // Sidebar scopes & quick queues
  document.querySelector(".sidebar-nav").addEventListener("click", (e) => {
    const scopeBtn = e.target.closest("[data-scope]");
    if (scopeBtn) {
      state.scope = scopeBtn.dataset.scope;
      state.filters.status = "";
      state.filters.client = "";
      setMobileSidebar(false);
      render();
      return;
    }
    const quickBtn = e.target.closest("[data-quick]");
    if (quickBtn) {
      const q = quickBtn.dataset.quick;
      state.scope = "all";
      state.filters.client = "";
      state.filters.status = state.filters.status === q ? "" : q;
      setMobileSidebar(false);
      render();
      return;
    }
    const clientBtn = e.target.closest("[data-client]");
    if (clientBtn) {
      const c = clientBtn.dataset.client;
      state.scope = "all";
      state.filters.status = "";
      state.filters.client = state.filters.client === c ? "" : c;
      setMobileSidebar(false);
      render();
    }
  });

  // Dataset switcher
  document.querySelectorAll("[data-dataset]").forEach((btn) => {
    btn.addEventListener("click", () => setDataset(btn.dataset.dataset));
  });

  // Load panel toggle
  dom["toggle-load-btn"].addEventListener("click", () => {
    state.showLoadPanel = !state.showLoadPanel;
    render();
  });

  // Overload quick focus
  dom["overload-focus-btn"].addEventListener("click", () => {
    state.filters.status = "attention";
    state.view = "urgency";
    render();
  });

  // KPI clicks filter by status (toggle)
  dom["kpi-strip"].addEventListener("click", (e) => {
    const card = e.target.closest("[data-kpi]");
    if (!card) return;
    const key = card.dataset.kpi;
    state.filters.status = state.filters.status === key ? "" : key;
    render();
  });

  // Load panel row clicks
  dom["load-panel"].addEventListener("click", (e) => {
    const ownerRow = e.target.closest("[data-owner-filter]");
    if (ownerRow) {
      const code = ownerRow.dataset.ownerFilter;
      state.filters.owner = state.filters.owner === code ? "" : code;
      render();
      return;
    }
    const clientRow = e.target.closest("[data-client-filter]");
    if (clientRow) {
      const name = clientRow.dataset.clientFilter;
      state.filters.client = state.filters.client === name ? "" : name;
      render();
    }
  });

  // Filters
  dom["search-input"].addEventListener("input", (e) => {
    state.filters.search = e.target.value;
    render();
  });
  dom["filter-client"].addEventListener("change", (e) => { state.filters.client = e.target.value; render(); });
  dom["filter-owner"].addEventListener("change", (e) => { state.filters.owner = e.target.value; render(); });
  dom["filter-status"].addEventListener("change", (e) => { state.filters.status = e.target.value; render(); });
  dom["filter-priority"].addEventListener("change", (e) => { state.filters.priority = e.target.value; render(); });
  dom["filter-type"].addEventListener("change", (e) => { state.filters.type = e.target.value; render(); });
  dom["sort-select"].addEventListener("change", (e) => { state.sort = e.target.value; render(); });

  // View mode toggle
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.view = btn.dataset.view;
      state.expandedLimits.clear();
      render();
    });
  });

  // Density toggle
  dom["density-toggle"].addEventListener("click", () => {
    state.compact = !state.compact;
    render();
  });

  // Board delegated clicks (toggle group, load more, open item drawer)
  dom["board"].addEventListener("click", (e) => {
    const groupToggle = e.target.closest("[data-toggle-group]");
    if (groupToggle) {
      const key = groupToggle.dataset.toggleGroup;
      if (state.collapsedGroups.has(key)) state.collapsedGroups.delete(key);
      else state.collapsedGroups.add(key);
      render();
      return;
    }

    const moreBtn = e.target.closest("[data-more-group]");
    if (moreBtn) {
      const key = moreBtn.dataset.moreGroup;
      const amt = Number(moreBtn.dataset.moreAmount);
      const cur = state.expandedLimits.get(key) || (state.dataset === "overloaded" ? INITIAL_GROUP_LIMIT_OVERLOADED : INITIAL_GROUP_LIMIT_NORMAL);
      state.expandedLimits.set(key, cur + amt);
      render();
      return;
    }

    const allBtn = e.target.closest("[data-all-group]");
    if (allBtn) {
      state.expandedLimits.set(allBtn.dataset.allGroup, Number(allBtn.dataset.total));
      render();
      return;
    }

    const openRow = e.target.closest("[data-open-id]");
    if (openRow) {
      openDrawer(openRow.dataset.openId);
    }
  });

  // Drawer close
  dom["drawer-close"].addEventListener("click", closeDrawer);
  dom["drawer-backdrop"].addEventListener("click", closeDrawer);

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!dom["detail-drawer"].hidden) closeDrawer();
      else setMobileSidebar(false);
    } else if (e.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "SELECT") {
      e.preventDefault();
      dom["search-input"].focus();
    }
  });
}

/* ---------- Bootstrap ---------- */

async function main() {
  initTheme();
  cacheDom();
  bindEvents();

  try {
    const [workRes, peopleRes] = await Promise.all([
      fetch("data/work-items.json"),
      fetch("data/people-and-clients.json"),
    ]);
    if (!workRes.ok || !peopleRes.ok) throw new Error("Failed to load dataset files.");

    const workData = await workRes.json();
    const metaData = await peopleRes.json();

    state.today = workData.today;
    state.rawItems = workData.items;
    state.people = metaData.people || [];
    state.clientsMeta = metaData.clients || [];
    state.peopleMap = new Map(state.people.map((p) => [p.initials, p]));

    render();
  } catch (err) {
    dom["board"].innerHTML = `
      <div class="empty-state">
        <h3>Could not load data</h3>
        <p>Run this folder over HTTP (for example <code>python3 -m http.server 8000</code> or <code>npx serve .</code>) so the browser can read <code>data/work-items.json</code>.</p>
      </div>`;
    console.error(err);
  }
}

main();
