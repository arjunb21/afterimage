// Afterimage dashboard: read-only. Every value from the API is inserted as text, never as HTML.

const DAY = 86_400_000;
const WINDOW_DAYS = 14;
const REFRESH_MS = 30_000;
const SVGNS = "http://www.w3.org/2000/svg";

const state = { overview: null, clientId: null, data: null, open: new Set(), loading: null, again: false, error: null, scrolledTo: null };

// ---------- small DOM helpers ----------
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  setAttrs(e, attrs);
  append(e, children);
  return e;
}
function svg(tag, attrs = {}, ...children) {
  const e = document.createElementNS(SVGNS, tag);
  setAttrs(e, attrs);
  append(e, children);
  return e;
}
function setAttrs(e, attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") e.setAttribute("class", v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
}
function append(e, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false || c === "") continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

// ---------- formatting ----------
function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}
function fmt(at, tz, opts = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) {
  if (at === null || at === undefined) return "never";
  try {
    return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: tz }).format(at);
  } catch {
    return new Intl.DateTimeFormat("en-GB", opts).format(at);
  }
}
const ago = (at, now) => (at ? `${formatDuration(now - at)} ago` : "never");
const LANG = { nl: "Dutch", en: "English" };
const TYPE = { widget: "website widget", http: "HTTP API", openai: "OpenAI-compatible API" };

// ---------- glyphs (drawn, one stroke weight) ----------
function glyph(kind) {
  const s = svg("svg", { viewBox: "0 0 12 12", width: 12, height: 12, "aria-hidden": "true" });
  const stroke = { fill: "none", stroke: "currentColor", "stroke-width": 1.6 };
  switch (kind) {
    case "UP_TO_DATE":
    case "ok":
      s.append(svg("circle", { cx: 6, cy: 6, r: 4.6, fill: "currentColor" }));
      break;
    case "STALE":
      s.append(svg("circle", { cx: 6, cy: 6, r: 4.4, ...stroke }), svg("path", { d: "M6 1.6 A4.4 4.4 0 0 0 6 10.4 Z", fill: "currentColor" }));
      break;
    case "WRONG":
    case "error":
      s.append(svg("path", { d: "M2.2 2.2 L9.8 9.8 M9.8 2.2 L2.2 9.8", ...stroke, "stroke-width": 2 }));
      break;
    case "DODGED":
      s.append(svg("circle", { cx: 6, cy: 6, r: 4.4, ...stroke }), svg("path", { d: "M3.6 6 H8.4", ...stroke }));
      break;
    case "cannot_probe":
      s.append(svg("rect", { x: 1.8, y: 1.8, width: 8.4, height: 8.4, ...stroke }), svg("path", { d: "M1.8 10.2 L10.2 1.8", ...stroke }));
      break;
    default:
      s.append(svg("path", { d: "M6 1.5 L10.8 10.2 H1.2 Z", ...stroke }));
  }
  return s;
}
const VERDICT = { UP_TO_DATE: "Up to date", STALE: "Stale", WRONG: "Wrong", DODGED: "Dodged" };
const STATUS = { ok: "Answering", cannot_probe: "Can't probe", error: "Failing" };
function verdictTag(v) {
  const k = v ?? "failed";
  return el("span", { class: `tag ${k}` }, glyph(k), v ? VERDICT[v] : "No answer");
}
function statusTag(st) {
  return el("span", { class: `tag ${st}` }, glyph(st), STATUS[st] ?? st);
}
function chevron() {
  return svg("svg", { viewBox: "0 0 10 10", width: 10, height: 10, "aria-hidden": "true" }, svg("path", { d: "M3 1.5 L7 5 L3 8.5", fill: "none", stroke: "currentColor", "stroke-width": 1.6 }));
}
function warnIcon() {
  return svg("svg", { viewBox: "0 0 12 12", width: 12, height: 12, "aria-hidden": "true" }, svg("path", { d: "M6 1.5 L10.8 10.2 H1.2 Z M6 5 V7.2", fill: "none", stroke: "currentColor", "stroke-width": 1.4 }));
}

// ---------- data ----------
async function getJSON(url) {
  const r = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", credentials: "same-origin" });
  if (r.status === 401) throw new Error("The dashboard needs its token again. Open the link with ?token=… once, then reload.");
  if (!r.ok) throw new Error(`The dashboard answered HTTP ${r.status}.`);
  return r.json();
}

function clientFromHash() {
  const m = /(?:^#|&)c=([^&]+)/.exec(location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}

async function load() {
  if (state.loading) {
    // A refresh is running: load once more when it ends, so a client switch is never lost.
    state.again = true;
    return state.loading;
  }
  state.loading = loadOnce().finally(() => {
    state.loading = null;
    if (state.again) {
      state.again = false;
      return load();
    }
  });
  return state.loading;
}

async function loadOnce() {
  const btn = document.getElementById("refresh");
  btn.disabled = true;
  try {
    const overview = await getJSON("/api/overview");
    state.overview = overview;
    const wanted = clientFromHash();
    const ids = overview.clients.map((c) => c.id);
    const busiest = [...overview.clients].sort((a, b) => b.openEpisodes - a.openEpisodes)[0];
    // The client in the URL, else the one on screen, else the one with the most problems.
    state.clientId = wanted && ids.includes(wanted) ? wanted : state.clientId && ids.includes(state.clientId) ? state.clientId : (busiest?.id ?? null);
    if (state.clientId) {
      const id = encodeURIComponent(state.clientId);
      const [episodes, changes, probes] = await Promise.all([
        getJSON(`/api/clients/${id}/episodes`),
        getJSON(`/api/clients/${id}/changes`),
        getJSON(`/api/clients/${id}/probes`),
      ]);
      state.data = { episodes, changes, probes };
    } else {
      state.data = null;
    }
    state.error = null;
  } catch (e) {
    state.error = e instanceof Error ? e.message : String(e);
  } finally {
    btn.disabled = false;
  }
  render();
}

// ---------- render ----------
function render() {
  const focusKey = document.activeElement?.dataset?.key;
  renderRail();
  renderNotices();
  const view = document.getElementById("view");
  view.replaceChildren(...renderView());
  labelCells(view);
  if (focusKey) document.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
  if (state.scrolledTo !== state.clientId) {
    // Only when the client changes, so a refresh never moves the page under the reader.
    state.scrolledTo = state.clientId;
    const link = document.querySelector('.clients a[aria-current="page"]');
    const list = link?.closest("ul");
    if (link && list && list.scrollWidth > list.clientWidth) list.scrollLeft = link.offsetLeft - 16;
  }
}

// On narrow screens tables stack, and each cell shows its column name from data-label.
function labelCells(root) {
  for (const table of root.querySelectorAll("table")) {
    const names = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    for (const tr of table.querySelectorAll("tbody > tr:not(.evidence)")) {
      [...tr.children].forEach((td, i) => td.setAttribute("data-label", names[i] === "Evidence" ? "" : (names[i] ?? "")));
    }
  }
}

function renderRail() {
  const list = document.getElementById("client-list");
  const ov = state.overview;
  list.replaceChildren(
    ...(ov?.clients ?? []).map((c) => {
      const n = c.openEpisodes;
      return el(
        "li",
        {},
        el(
          "a",
          { href: `#c=${encodeURIComponent(c.id)}`, "aria-current": c.id === state.clientId ? "page" : null },
          el("span", { class: "name" }, c.name),
          el("span", { class: `count${n ? " hot" : ""}` }, n ? `${n} stale` : "current"),
        ),
      );
    }),
  );
  const upd = document.getElementById("updated");
  if (state.error) upd.textContent = "Last refresh failed.";
  else if (ov) upd.textContent = `Updated ${fmt(ov.now, undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}; refreshes every 30 s.`;
}

function renderNotices() {
  const box = document.getElementById("notices");
  const items = [];
  if (state.error) items.push(el("p", { class: "notice bad", role: "alert" }, warnIcon(), state.error));
  for (const w of state.overview?.modelWarnings ?? []) items.push(el("p", { class: "notice" }, warnIcon(), `Local model: ${w}.`));
  box.replaceChildren(...items);
}

function renderView() {
  const ov = state.overview;
  if (!ov) return [el("p", { class: "loading" }, state.error ? "Nothing to show yet." : "Loading findings…")];
  if (!ov.clients.length) {
    return [
      el("div", { class: "client-head" }, el("h1", {}, "No clients yet")),
      el("p", { class: "empty" }, "Afterimage has no valid client files. Create one with ", el("code", {}, "afterimage init <client-id>"), ", fill it in, then check it with ", el("code", {}, "afterimage validate"), "."),
    ];
  }
  const client = ov.clients.find((c) => c.id === state.clientId);
  if (!client || !state.data) return [];
  const now = ov.now;
  const tz = client.timezone;
  const { episodes } = state.data;
  const open = episodes.filter((e) => e.closedAt === null).sort((a, b) => a.openedAt - b.openedAt);
  const closed = episodes.filter((e) => e.closedAt !== null && e.closedAt > now - WINDOW_DAYS * DAY);

  return [
    header(client, open, now, tz),
    staleNow(client, open, now, tz),
    strip(client, episodes, now, tz),
    recentlyFixed(client, closed, tz),
    agentsAndSources(client, now, tz),
    answers(client, state.data.probes, tz),
    changes(state.data.changes, tz),
  ];
}

function agentName(client, id) {
  return client.agents.find((a) => a.id === id)?.name ?? id;
}
function what(ch) {
  if (!ch) return "a fact";
  return `${ch.attribute} of ${ch.entity}`;
}
function valuePair(ch) {
  if (!ch) return null;
  if (ch.type === "added") return el("div", { class: "values" }, el("span", { class: "lbl" }, "new on the website:"), el("ins", {}, ch.newValue || ch.newText));
  if (ch.type === "removed") return el("div", { class: "values" }, el("del", {}, ch.oldValue || ch.oldText), el("span", { class: "lbl" }, "removed from the website"));
  return el(
    "div",
    { class: "values" },
    el("span", { class: "lbl" }, "was"),
    el("del", {}, ch.oldValue || ch.oldText),
    el("span", { class: "lbl" }, "now"),
    el("ins", {}, ch.newValue || ch.newText),
  );
}

function sectionHead(title, n, id) {
  return el("div", { class: "sec-head" }, el("h2", { id }, title), n === undefined ? null : el("span", { class: "n" }, String(n)));
}

function header(client, open, now, tz) {
  const lastCheck = Math.max(0, ...client.sources.map((s) => s.lastSuccessAt ?? 0)) || null;
  const longest = open[0];
  const headline = open.length
    ? el("p", { class: "headline" }, el("strong", {}, `${open.length} ${open.length === 1 ? "agent answer is" : "agent answers are"} out of date`), longest ? [", the oldest for ", el("span", { class: "nowrap" }, formatDuration(now - longest.openedAt)), "."] : ".")
    : el("p", { class: "headline calm" }, el("strong", {}, "Every agent gave the current answer"), " the last time it was asked.");
  return el(
    "header",
    { class: "client-head" },
    el("h1", {}, client.name),
    el(
      "p",
      { class: "meta" },
      el("span", {}, `${client.agents.length} ${client.agents.length === 1 ? "agent" : "agents"}, ${client.sources.length} ${client.sources.length === 1 ? "source" : "sources"}`),
      el("span", {}, `Website last read ${ago(lastCheck, now)}`),
      el("span", {}, `${client.queued} ${client.queued === 1 ? "question" : "questions"} waiting`),
      el("span", {}, `Times in ${tz}`),
    ),
    headline,
  );
}

function staleNow(client, open, now, tz) {
  const sec = el("section", { "aria-labelledby": "h-stale" }, sectionHead("Out of date now", open.length, "h-stale"));
  if (!open.length) {
    sec.append(el("p", { class: "sec-note" }, "No agent is giving an old or wrong answer. Afterimage keeps asking after every website change and spot-checks facts that did not change."));
    return sec;
  }
  const tbody = el("tbody");
  for (const ep of open) {
    const key = `ep-${ep.id}`;
    const isOpen = state.open.has(ep.id);
    const lastProbe = ep.probes?.[0];
    tbody.append(
      el(
        "tr",
        { class: isOpen ? "is-open" : null },
        el("td", { class: "dur" }, el("strong", {}, formatDuration(now - ep.openedAt)), el("span", { class: "sub" }, `since ${fmt(ep.openedAt, tz)}`)),
        el("td", {}, el("span", { class: "what" }, agentName(client, ep.agentId)), el("span", { class: "sub" }, TYPE[client.agents.find((a) => a.id === ep.agentId)?.type] ?? "")),
        el("td", {}, el("span", { class: "what" }, what(ep.change)), valuePair(ep.change)),
        el(
          "td",
          {},
          verdictTag(ep.verdict),
          el("span", { class: "sub" }, `${ep.staleProbes} ${ep.staleProbes === 1 ? "answer" : "answers"} out of date`),
          el("span", { class: "sub" }, ep.nextReprobeAt ? `asks again ${fmt(ep.nextReprobeAt, tz, { hour: "2-digit", minute: "2-digit" })}` : lastProbe ? `last asked ${fmt(lastProbe.askedAt, tz)}` : ""),
        ),
        el(
          "td",
          { class: "num" },
          el(
            "button",
            { type: "button", class: "toggle", "aria-expanded": String(isOpen), "aria-controls": `ev-${ep.id}`, "data-key": key, "data-episode": ep.id },
            chevron(),
            "Evidence",
          ),
        ),
      ),
    );
    if (isOpen) tbody.append(el("tr", { class: "evidence", id: `ev-${ep.id}` }, el("td", { colspan: 5 }, evidence(client, ep, tz))));
  }
  sec.append(
    el(
      "div",
      { class: "table-wrap" },
      el(
        "table",
        { class: "stale-table" },
        el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Out of date for"), el("th", { scope: "col" }, "Agent"), el("th", { scope: "col" }, "Fact on the website"), el("th", { scope: "col" }, "Verdict"), el("th", { scope: "col", class: "num" }, el("span", { class: "sr" }, "Evidence")))),
        tbody,
      ),
    ),
  );
  return sec;
}

function evidence(client, ep, tz) {
  const ch = ep.change;
  const site = el("div", { class: "site" }, el("h3", {}, "Website"));
  if (ch) {
    if (ch.oldText) site.append(el("p", {}, el("span", { class: "sub" }, `Before (read ${fmt(ch.previousFetchAt, tz)})`), el("del", {}, ch.oldText)));
    if (ch.newText) site.append(el("p", {}, el("span", { class: "sub" }, `After (seen ${fmt(ch.detectedAt, tz)})`), el("ins", {}, ch.newText)));
    site.append(el("p", { class: "sub" }, `Source: ${ch.sourceId}`));
  } else {
    site.append(el("p", { class: "sub" }, "The website change was removed by the retention limits."));
  }
  const list = el("ol");
  for (const p of ep.probes ?? []) {
    const shot = p.screenshot ? `/screenshots/${encodeURIComponent(client.id)}/${encodeURIComponent(p.screenshot)}` : null;
    list.append(
      el(
        "li",
        {},
        el("div", {}, el("span", { class: "q" }, p.question), el("span", { class: "sub" }, `${LANG[p.lang] ?? p.lang}, asked ${fmt(p.askedAt, tz)}${p.purpose === "reprobe" ? ", asked again" : ""}`), p.answer ? el("blockquote", {}, p.answer) : el("p", { class: "sub" }, p.error ?? "No answer.")),
        verdictTag(p.verdict),
        p.verdict ? el("p", { class: "why" }, `Confidence ${Number(p.confidence ?? 0).toFixed(2)}, judged by ${p.judgeMethod === "llm" ? "the local model" : "rules"}: ${p.judgeReason ?? ""}`) : null,
        shot ? el("a", { class: "shot", href: shot, target: "_blank", rel: "noopener" }, el("img", { src: shot, alt: `Screenshot of the widget after the question "${p.question}"`, loading: "lazy", width: 288, height: 180 })) : null,
      ),
    );
  }
  if (!(ep.probes ?? []).length) list.append(el("li", {}, el("p", { class: "sub" }, "The answers were removed by the retention limits.")));
  return el("div", { class: "ev" }, site, el("div", {}, el("h3", {}, "Questions and answers"), list));
}

function strip(client, episodes, now, tz) {
  const start = now - WINDOW_DAYS * DAY;
  const pct = (t) => `${(((Math.max(t, start) - start) / (now - start)) * 100).toFixed(3)}%`;
  const sec = el("section", { "aria-labelledby": "h-strip" }, sectionHead("Last 14 days", undefined, "h-strip"));
  sec.append(el("p", { class: "sec-note" }, "Each bar is a stretch of time in which the agent gave an old or wrong answer, from the first such answer until a check found it fixed."));
  const box = el("div", { class: "strip" });

  // Day ticks at local midnights in the client's time zone.
  const days = [];
  for (let t = start; t <= now; t += DAY / 4) {
    const label = fmt(t, tz, { day: "numeric" });
    if (days.length && days[days.length - 1].label === label) continue;
    days.push({ label, at: t });
  }
  const midnights = days.slice(1).map((d, i) => {
    // Walk back from the first sample of a new day to its local midnight, hour by hour.
    let t = d.at;
    while (fmt(t - 3_600_000, tz, { day: "numeric" }) === d.label) t -= 3_600_000;
    return { at: t, label: d.label, weekday: fmt(t, tz, { weekday: "short" }), i };
  });

  for (const a of client.agents) {
    const mine = episodes.filter((e) => e.agentId === a.id && (e.closedAt ?? now) > start);
    const total = mine.reduce((s, e) => s + ((e.closedAt ?? now) - Math.max(e.openedAt, start)), 0);
    const track = el("div", { class: "track", "aria-hidden": "true" });
    for (const m of midnights) {
      const t = el("span", { class: `tick${m.weekday === "Mon" ? " week" : ""}` });
      t.style.left = pct(m.at);
      track.append(t);
    }
    track.append(el("span", { class: "now-rule" }));
    for (const e of mine) {
      const b = el("span", { class: `bar${e.closedAt === null ? " open" : ""}${e.verdict === "WRONG" ? " wrong" : ""}` });
      const from = Math.max(e.openedAt, start);
      const to = e.closedAt ?? now;
      b.style.left = pct(from);
      b.style.width = `${(((to - from) / (now - start)) * 100).toFixed(3)}%`;
      track.append(b);
    }
    const summary = mine.length ? `${mine.length} ${mine.length === 1 ? "stretch" : "stretches"} out of date, ${formatDuration(total)} in total${mine.some((e) => e.closedAt === null) ? ", still out of date" : ""}` : "always current";
    box.append(
      el(
        "div",
        { class: "strip-row" },
        el("span", { class: "who", title: a.name }, a.name),
        track,
        el("span", { class: `total${total ? " hot" : ""}` }, total ? formatDuration(total) : "none", el("span", { class: "sr" }, `: ${summary}`)),
      ),
    );
  }
  const axis = el("div", { class: "axis", "aria-hidden": "true" });
  for (const m of midnights) {
    if (m.i % 2) continue;
    const s = el("span", { class: m.i % 4 ? "minor" : null }, `${m.weekday} ${m.label}`);
    s.style.left = pct(m.at);
    axis.append(s);
  }
  const nowLabel = el("span", { class: "end" }, "now");
  nowLabel.style.left = "100%";
  axis.append(nowLabel);
  box.append(el("div", { class: "strip-axis" }, el("span"), axis, el("span", { class: "total" }, "total")));
  sec.append(box);
  sec.append(
    el(
      "p",
      { class: "strip-key" },
      el("span", {}, el("i", { class: "swatch", "aria-hidden": "true" }), "old answer"),
      el("span", {}, el("i", { class: "swatch wrong", "aria-hidden": "true" }), "wrong answer"),
      el("span", {}, "Thin lines mark midnight, darker lines Monday."),
    ),
  );
  return sec;
}

function recentlyFixed(client, closed, tz) {
  const sec = el("section", { "aria-labelledby": "h-fixed" }, sectionHead("Closed in the last 14 days", closed.length, "h-fixed"));
  if (!closed.length) {
    sec.append(el("p", { class: "sec-note" }, "Nothing was closed in this period."));
    return sec;
  }
  const rows = closed
    .sort((a, b) => b.closedAt - a.closedAt)
    .map((ep) =>
      el(
        "tr",
        {},
        el("td", {}, el("span", { class: "what" }, agentName(client, ep.agentId))),
        el("td", {}, what(ep.change), valuePair(ep.change)),
        el("td", {}, formatDuration(ep.closedAt - ep.openedAt), el("span", { class: "sub" }, `from ${fmt(ep.openedAt, tz)}`)),
        el("td", {}, ep.closeReason === "superseded" ? "Website changed again" : "Fixed", el("span", { class: "sub" }, fmt(ep.closedAt, tz))),
      ),
    );
  sec.append(
    el(
      "div",
      { class: "table-wrap" },
      el(
        "table",
        {},
        el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Agent"), el("th", { scope: "col" }, "Fact"), el("th", { scope: "col" }, "Out of date for"), el("th", { scope: "col" }, "Closed"))),
        el("tbody", {}, rows),
      ),
    ),
  );
  return sec;
}

function safeHref(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function agentsAndSources(client, now, tz) {
  const agents = el(
    "section",
    { "aria-labelledby": "h-agents" },
    sectionHead("Agents", client.agents.length, "h-agents"),
    el(
      "div",
      { class: "table-wrap" },
      el(
        "table",
        {},
        el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Agent"), el("th", { scope: "col" }, "Status"), el("th", { scope: "col" }, "Last asked"))),
        el(
          "tbody",
          {},
          client.agents.map((a) =>
            el(
              "tr",
              {},
              el("td", {}, el("span", { class: "what" }, a.name), el("span", { class: "sub" }, `${TYPE[a.type] ?? a.type}, ${a.languages.map((l) => LANG[l] ?? l).join(" and ")}${a.enabled ? "" : ", paused"}`)),
              el("td", {}, statusTag(a.status), a.statusReason ? el("span", { class: "reason" }, a.statusReason) : null),
              el("td", {}, ago(a.lastProbeAt, now), el("span", { class: "sub" }, a.lastProbeAt ? fmt(a.lastProbeAt, tz) : "")),
            ),
          ),
        ),
      ),
    ),
  );
  const sources = el(
    "section",
    { "aria-labelledby": "h-sources" },
    sectionHead("Website sources", client.sources.length, "h-sources"),
    el(
      "div",
      { class: "table-wrap" },
      el(
        "table",
        {},
        el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Source"), el("th", { scope: "col" }, "Last read"), el("th", { scope: "col" }, "Every"))),
        el(
          "tbody",
          {},
          client.sources.map((s) => {
            const href = safeHref(s.url);
            return el(
              "tr",
              {},
              el("td", {}, el("span", { class: "what" }, s.id), el("span", { class: "sub" }, `${s.type.toUpperCase()}${s.render ? `, read with ${s.render === "browser" ? "a browser" : "a plain fetch"}` : ""}`), href ? el("a", { class: "url", href, rel: "noreferrer noopener", target: "_blank" }, s.url) : el("span", { class: "url" }, s.url)),
              el(
                "td",
                {},
                ago(s.lastSuccessAt, now),
                s.failures ? el("span", { class: "tag error" }, glyph("error"), `${s.failures} failed ${s.failures === 1 ? "read" : "reads"}`) : null,
                s.failures && s.lastError ? el("span", { class: "reason" }, s.lastError) : null,
              ),
              el("td", {}, formatDuration(s.everyMs)),
            );
          }),
        ),
      ),
    ),
  );
  return el("div", { class: "grid-2" }, agents, sources);
}

function answers(client, probes, tz) {
  const sec = el("section", { "aria-labelledby": "h-answers" }, sectionHead("Latest answers", probes.length, "h-answers"));
  if (!probes.length) {
    sec.append(el("p", { class: "sec-note" }, "No questions asked yet. Afterimage asks after it sees a website change, or at the next spot check."));
    return sec;
  }
  const PURPOSE = { change: "after a change", reprobe: "asked again", spot_check: "spot check" };
  sec.append(
    el(
      "div",
      { class: "table-wrap" },
      el(
        "table",
        {},
        el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Asked"), el("th", { scope: "col" }, "Agent"), el("th", { scope: "col" }, "Question"), el("th", { scope: "col" }, "Answer"), el("th", { scope: "col" }, "Verdict"))),
        el(
          "tbody",
          {},
          probes.slice(0, 40).map((p) =>
            el(
              "tr",
              {},
              el("td", {}, fmt(p.askedAt, tz), el("span", { class: "sub" }, PURPOSE[p.purpose] ?? p.purpose)),
              el("td", {}, agentName(client, p.agentId), el("span", { class: "sub" }, LANG[p.lang] ?? p.lang)),
              el("td", {}, el("span", { class: "quote" }, p.question)),
              el("td", {}, p.answer ? el("span", { class: "clamp", title: p.answer }, p.answer) : el("span", { class: "sub" }, p.error ?? "No answer")),
              el("td", {}, verdictTag(p.verdict), p.verdict ? el("span", { class: "sub" }, `${Number(p.confidence ?? 0).toFixed(2)}, ${p.judgeMethod === "llm" ? "model" : "rules"}`) : null),
            ),
          ),
        ),
      ),
    ),
  );
  return sec;
}

function changes(list, tz) {
  const sec = el("section", { "aria-labelledby": "h-changes" }, sectionHead("Website changes", list.length, "h-changes"));
  if (!list.length) {
    sec.append(el("p", { class: "sec-note" }, "No meaningful change seen yet. The first read of each source is the baseline."));
    return sec;
  }
  sec.append(
    el(
      "div",
      { class: "table-wrap" },
      el(
        "table",
        {},
        el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Seen"), el("th", { scope: "col" }, "Source"), el("th", { scope: "col" }, "Change"))),
        el(
          "tbody",
          {},
          list.slice(0, 40).map((c) => el("tr", {}, el("td", {}, fmt(c.detectedAt, tz)), el("td", {}, c.sourceId), el("td", {}, el("span", { class: "what" }, what(c)), valuePair(c)))),
        ),
      ),
    ),
  );
  return sec;
}

// ---------- events ----------
document.addEventListener("click", (e) => {
  const btn = e.target instanceof Element ? e.target.closest("button[data-episode]") : null;
  if (!btn) return;
  const id = Number(btn.dataset.episode);
  if (state.open.has(id)) state.open.delete(id);
  else state.open.add(id);
  render();
});
document.getElementById("refresh").addEventListener("click", () => load());
window.addEventListener("hashchange", () => {
  state.open.clear();
  load().then(() => document.getElementById("main").focus());
});
setInterval(() => {
  if (document.visibilityState === "visible") load();
}, REFRESH_MS);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") load();
});
load();
