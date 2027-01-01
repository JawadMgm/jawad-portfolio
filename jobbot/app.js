/* One screen, two sources: /api/data and /act on Mahir's PC, or window.SAMPLE (sample.js) in the public demo.
   Ad and to-do text is untrusted: it only ever reaches the page through text nodes (see el). */
"use strict";

const demo = window.SAMPLE;
const VIEWS = { home: "Overview", strong: "Strong matches", approved: "Approved", all: "All open", applied: "Applied" };
const BOARD = 12, NEEDS = 4; // rows on the overview before "See all" and "Show all"
const $ = (id) => document.getElementById(id);
let data, shownJson, timer, pressedAt = 0;
let opened, needsAll = false; // the row that is open (undefined: the first one)

// ---------- small helpers ----------

function el(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...kids.flat().filter((k) => k != null && k !== ""));
  return node;
}

const button = (label, key, fn, cls) => el("button", { type: "button", "data-key": key, class: cls, onclick: fn }, label);
const act = (what, label, fields, cls, about) => {
  const b = button(label, what + Object.values(fields), () => press(what, fields), cls);
  b.setAttribute("aria-label", `${label}: ${about}`);
  return b;
};
const link = (url, label, about) => /^https?:\/\//.test(url || "")
  ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", "aria-label": `${label}: ${about} (new tab)` }, label) : null;
const plural = (n, one, many) => `${n.toLocaleString("en")} ${n === 1 ? one : many || one + "s"}`;

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysTo = (day) => Math.round((Date.parse(day) - Date.parse(data.today)) / 864e5);
const pretty = (day, opts) => new Date(day + "T00:00").toLocaleDateString("en-GB", opts || { day: "numeric", month: "short" });

function when(day, verb) {
  if (!day) return verb === "closes" ? "no closing date shown" : "";
  const n = daysTo(day);
  if (n < 0) return "date passed";
  return `${verb} ${n === 0 ? "today" : n === 1 ? "tomorrow" : `${pretty(day)}, in ${n} days`}`;
}
const stamp = (t) => `${t.slice(0, 10) === data.today ? "today" : pretty(t.slice(0, 10))} ${t.slice(11, 16)}`; // "2027-01-01 12:21"
const cap = (s) => s && s[0].toUpperCase() + s.slice(1);

// ---------- groups ----------

const isStrong = (j) => (j.score || 0) >= 7;
function groups() {
  return {
    strong: data.open.filter((j) => isStrong(j) && !j.approved),
    approved: data.open.filter((j) => j.approved),
    all: data.open,
    applied: data.applied,
  };
}
const autoLive = () => data.auto.on && !data.auto.paused;
const queued = () => data.open.filter((j) => j.approved && !j.hold);
/* What the applier is doing. "working" without a running program means it died: the next check starts it again. */
function sending() {
  const a = data.applier, n = queued().length;
  if (a.state === "signin") return a.running
    ? { mode: "ask", head: "Waiting for you to sign in", note: a.note }
    : { mode: "ask", head: "Sign-in needed", note: a.note, go: "Sign in and apply" };
  if (a.running) return { mode: "on", head: "Applying now", note: a.note.replace(/^Applying: /, "") || "Starting" };
  if (n && Date.now() - pressedAt < 20000) return { mode: "on", head: "Starting", note: "Opening the agent's Chrome window." };
  if (a.state === "error") return { mode: "ask", head: "Applying stopped", note: a.note.replace(/^Applying stopped: /, ""), go: "Try applying again" };
  if (n) return { mode: "wait", note: `${n} queued to send, at the next check within 15 minutes.`, go: "Send now" };
  return { mode: "" };
}
let view = "home";
function readHash() { // #how and #view are places on the page, not lists: they leave the list alone
  const h = location.hash.slice(1) || "home";
  if (Object.hasOwn(VIEWS, h)) view = h;
}

// ---------- the board ----------

/* A flap is one cell of the board. A keyed one falls to its new text when that text changes. */
const shown = new Map();
const still = matchMedia("(prefers-reduced-motion: reduce)");
const flap = (cls, ...kids) => el("span", { class: "flap " + cls }, el("span", {}, ...kids));
function turning(key, [text, cls]) {
  const now = flap("state " + cls, text), old = shown.get(key);
  shown.set(key, [text, cls]);
  if (old && old[0] !== text && !still.matches) {
    const leaf = flap("state leaf " + old[1], old[0]);
    leaf.setAttribute("aria-hidden", "true");
    leaf.addEventListener("animationend", () => leaf.remove());
    now.append(leaf);
  }
  return now;
}
const keyOf = (x) => `${x.title}|${x.company}`;

/* The same rule as auto_approve() in jobbot.py, worked out by dashboard.py. */
const canAuto = (j) => !j.approved && (j.canAuto ?? (isStrong(j) && !j.checks.length));
const isSending = (j) => data.applier.running && data.applier.num === j.num;
function stateOf(j) {
  if (isSending(j)) return ["Sending", "going"];
  if (j.approved) return j.hold ? ["On hold", "stop"] : ["Queued", "going"];
  if (isStrong(j) && j.checks.length) return ["Check first", "check"];
  if (!canAuto(j) || !data.auto.on) return ["Your call", ""];
  if (data.auto.paused) return ["Paused", ""];
  if (sending().mode === "ask") return ["Waiting", ""]; // signed out or stopped: nothing goes until that is fixed
  return data.auto.today >= data.auto.daily ? ["Limit reached", ""] : ["Can auto-send", "auto"];
}

/* Approve and "Apply anyway" send a real application, so each button names its job. */
function jobActs(j, name) {
  const f = { num: j.num }, open = link(j.link, "Open ad", name), skip = act("skip", "Skip", f, null, name);
  if (isSending(j)) return [open]; // too late to skip: it is being sent
  if (!j.approved) return [act("approve", j.checks.length ? "Apply anyway" : "Approve", f, "go", name), skip, open];
  if (!j.hold) return [skip, open];
  const again = act("retry", /^(checks|salary)$/.test(j.holdKind) ? "Apply anyway" : "Try again", f, "go", name);
  const sent = act("sent", "I applied", f, j.holdKind === "manual" ? "go" : null, name);
  return [...(j.holdKind === "manual" ? [sent] : /^(checks|salary)$/.test(j.holdKind) ? [again] : [again, sent]), skip, open];
}

const dayFlap = (day) => day ? flap("day", el("b", {}, daysTo(day) === 0 ? "Today" : pretty(day, { weekday: "short" })), " ", el("b", {}, pretty(day))) : flap("day", "No date");

/* One row of the board. "more" is what opens under it; without it the row is not a button. */
function boardRow(id, x, day, state, label, more) {
  const cells = [dayFlap(day), flap("role", x.title), flap("firm", x.company), flap("ask", `Tk ${x.ask || "?"}`), flap("score", String(x.score ?? "–")), turning(keyOf(x), state)];
  if (!more) return el("li", {}, el("div", { class: "row" }, cells));
  const open = opened === id;
  return el("li", {},
    el("button", { type: "button", class: "row", "data-key": "row" + id, "aria-expanded": String(open), "aria-label": label, onclick: () => { opened = open ? null : id; draw(); } }, cells),
    open ? el("div", { class: "more" }, more()) : null);
}

const jobRow = (j) => {
  const name = `${j.title} at ${j.company}`, state = stateOf(j);
  return boardRow(j.num, j, j.deadline, state,
    `${name}. ${cap(when(j.deadline, "closes"))}. Ask Tk ${j.ask || "?"}. Match ${j.score ?? "unknown"} of 10. ${state[0]}.`, () => [
      el("div", { class: "why" },
        j.hold ? el("p", {}, el("b", {}, "On hold. "), j.hold) : null,
        (j.approved ? [] : j.checks).map((c) => el("p", {}, el("b", {}, "Check first: "), c)),
        j.reason ? el("p", {}, j.reason) : null,
        el("p", { class: "dim" }, `${cap(when(j.deadline, "closes"))}.`)),
      el("div", { class: "acts" }, jobActs(j, name))]);
};
const appliedRow = (a) => {
  const name = `${a.title} at ${a.company}`;
  return boardRow(keyOf(a) + a.date, a, a.date, ["Sent", "sent"], `${name}. Sent ${a.date ? pretty(a.date) : ""}. Asked Tk ${a.ask || "?"}.`,
    a.reason || a.link ? () => [el("div", { class: "why" }, a.reason ? el("p", {}, a.reason) : null), el("div", { class: "acts" }, link(a.link, "Open ad", name))] : null);
};
const board = (rows, applied) => el("div", { class: "board" },
  el("div", { class: "cols", "aria-hidden": "true" }, [applied ? "Sent" : "Closes", "Role", "Company", applied ? "Asked" : "Salary ask", "Match", "Status"].map((t) => el("span", {}, t))),
  el("ul", { class: "sheet" }, rows));

// ---------- the top of the page ----------

function drawTop(g) {
  const a = data.auto, s = sending(), run = data.last_run;
  const [state, line] = s.mode === "ask" ? [[data.applier.state === "signin" ? "Signed out" : "Stopped", "stop"], data.applier.state === "signin" ? "Nothing is sent until you sign in to Bdjobs." : "Sending has stopped. The reason is on Overview."]
    : s.mode === "on" ? [["Sending", "going"], / at /.test(s.note) ? `Sending to ${s.note} now.` : s.note]
    : data.busy ? [["Searching", "auto"], "Searching and scoring jobs now."]
    : data.stale ? [["Not running", "stop"], "The agent has missed its checks. Is the PC on and signed in?"]
    : !a.on ? [["By hand", ""], "It applies only to jobs you approve."]
    : a.paused ? [["Paused", "check"], "It picks nothing by itself until you press Resume. Jobs already approved still go."]
    : [["Running", "sent"], `Sends matches of ${a.score} and up by itself, ${a.daily} a day at most: ${a.today} so far today.`];
  $("state").replaceChildren(turning("top", state));
  const text = line + (s.mode === "wait" ? " " + s.note : "");
  if ($("line").textContent !== text) $("line").textContent = text;
  const facts = [];
  if (run) facts.push(`Last search ${stamp(run.time)}` + (run.open == null ? "." : `: ${plural(run.open, "ad")} read, ${run.new} new.`));
  else facts.push(`Last daily search: ${data.last_daily ? pretty(data.last_daily) : "never"}.`);
  facts.push(`Searches every ${data.search_hours} hours while the PC is on.`);
  if (data.last_tick) facts.push(`Last check-in ${stamp(data.last_tick)}.`);
  $("facts").textContent = facts.join(" ");
  $("sendgo").hidden = s.mode !== "wait";
  $("sendgo").textContent = s.go || "";
  $("pause").hidden = !a.on;
  $("pause").textContent = a.paused ? "Resume" : "Pause";
  $("pause").setAttribute("aria-label", `${a.paused ? "Resume" : "Pause"} applying by itself`);
  $("scan").textContent = data.busy ? "Searching" : "Search now";
  $("scan").setAttribute("aria-disabled", data.busy);
  $("keys").replaceChildren(...Object.entries(VIEWS).map(([k, name]) =>
    el("a", { href: "#" + k, "data-key": "tab" + k, "aria-current": k === view && "page" }, k === "home" ? name : `${name} ${g[k].length}`)));
}

// ---------- overview ----------

/* rank: lower comes first, because only the first few show until "Show all" is pressed. */
function needs(g) {
  const out = [], s = sending();
  const add = (rank, state, what, firm, why, acts, job) => out.push({ rank, job, node: el("li", { class: "need" },
    job ? turning(keyOf(job), state) : flap("state " + state[1], state[0]), flap("what", what, firm ? el("em", {}, " " + firm) : null), el("p", {}, why), el("div", { class: "acts" }, acts)) });
  if (s.mode === "ask") add(0, [data.applier.state === "signin" ? "Signed out" : "Stopped", "stop"], s.head, "", s.note, s.go && act("apply", s.go, {}, "go", "approved jobs"));
  for (const j of data.open.filter((x) => x.hold && !isSending(x))) add(3, stateOf(j), j.title, j.company, j.hold, jobActs(j, `${j.title} at ${j.company}`), j);
  for (const x of [...data.todo].sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"))) {
    const soon = x.due && daysTo(x.due) <= 1;
    add(soon ? 1 : 5, [x.due ? daysTo(x.due) < 0 ? "Overdue" : daysTo(x.due) === 0 ? "Today" : soon ? "Tomorrow" : pretty(x.due) : "To do", soon ? "check" : ""], x.text, "", "",
      [act("done", "Done", { todo: x.id }, "go", x.text), link(x.link, "Open", x.text)]);
  }
  // strong matches the agent will not take by itself, while there is still time
  for (const j of g.strong.filter((x) => x.deadline && daysTo(x.deadline) <= 3 && !(canAuto(x) && autoLive()))) {
    add(4, stateOf(j), j.title, j.company, `${cap(when(j.deadline, "closes"))}. Match ${j.score} of 10, ask Tk ${j.ask}.` +
      (j.checks.length ? ` Check first: ${j.checks.join("; ")}.` : ""), jobActs(j, `${j.title} at ${j.company}`), j); // "Apply anyway" covers the checks, so they must be in sight
  }
  for (const p of data.last_run?.problems || []) add(2, ["Problem", "stop"], "The last search had a problem", "", p);
  if (data.late) add(2, ["Late", "check"], "Today's report has not run yet", "", "Press Search now.");
  if (!data.telegram) add(6, ["Set up", ""], "Connect Telegram for updates on your phone", "", "Put your bot token in JobBot/secrets.json, message the bot, then run: python jobbot.py setup");
  if (!data.gmail) add(6, ["Set up", ""], "Connect Gmail to track LinkedIn applications", "", "Put a Gmail app password in JobBot/secrets.json.");
  return out.sort((a, b) => a.rank - b.rank);
}

function overview(g) {
  const since = (n) => data.applied.filter((a) => a.date && -daysTo(a.date) <= n).length;
  const need = needs(g), few = need.length > NEEDS + 1 && !needsAll, mine = new Set(need.map((n) => n.job));
  const jobs = data.open.filter((j) => !mine.has(j));
  if (opened === undefined) opened = jobs[0]?.num;
  return [
    el("section", {}, el("h2", {}, `Needs you (${need.length})`),
      need.length ? el("ul", { class: "sheet" }, (few ? need.slice(0, NEEDS) : need).map((n) => n.node)) : el("p", { class: "empty" }, "Nothing needs you right now."),
      need.length > NEEDS + 1 ? button(few ? `Show all ${need.length}` : "Show fewer", "needsall", () => { needsAll = !needsAll; draw(); }, "all") : null),
    el("section", {}, el("h2", {}, "Closing next"),
      jobs.length ? board(jobs.slice(0, BOARD).map(jobRow)) : el("p", { class: "empty" }, data.open.length ? "Every open job is in the list above." : EMPTY.all),
      jobs.length > BOARD ? el("a", { class: "all", href: "#all" }, `See all ${data.open.length} open jobs`) : null),
    el("section", {}, el("h2", {}, "Sent lately"),
      data.applied.length ? board(data.applied.slice(0, 5).map(appliedRow), true) : el("p", { class: "empty" }, EMPTY.applied),
      data.applied.length > 5 ? el("a", { class: "all", href: "#applied" }, `See all ${data.applied.length} sent`) : null,
      el("p", { class: "sum" }, `Sent ${since(0)} today, ${since(7)} in the last 7 days, ${since(30)} in the last 30. ${data.linkedin} Bdjobs applied list last read ${data.portal_read ? pretty(data.portal_read) : "never"}.`)),
    el("section", {}, el("h2", {}, "Activity"),
      data.log.length ? el("ul", { class: "log" }, data.log.map((x) => el("li", {}, el("time", {}, cap(stamp(x))), " ", x.slice(16).trim()))) : el("p", { class: "empty" }, "No activity yet.")),
  ];
}

// ---------- drawing and actions ----------

const EMPTY = {
  strong: "No strong matches waiting. Press Search now, or look through All open.",
  approved: "Nothing approved yet. Approve a job and the agent sends it, then moves it to Applied.",
  all: "No open jobs on the list. Press Search now to look for some.",
  applied: "Nothing applied yet.",
};

function draw() {
  const g = groups(), v = view, was = document.activeElement, key = was?.dataset?.key;
  const sheets = () => [...$("view").querySelectorAll("ul.sheet")];
  const list = was?.closest("ul.sheet"), at = list && [sheets().indexOf(list), [...list.children].indexOf(was.closest("li"))];
  drawTop(g);
  $("view").replaceChildren(...(v === "home" ? overview(g) : [
    el("h2", {}, `${VIEWS[v]} (${g[v].length})`),
    g[v].length ? board(g[v].map(v === "applied" ? appliedRow : jobRow), v === "applied") : el("p", { class: "empty" }, EMPTY[v]),
  ]));
  if (key && document.activeElement === document.body) { // redrawing removed the focused button: go to its copy, or the row now in its place
    const rows = at && sheets()[at[0]]?.children, next = rows?.[Math.min(at[1], rows.length - 1)];
    next?.setAttribute("tabindex", "-1");
    (document.querySelector(`[data-key="${key}"]`) || (next || $("view"))).focus({ preventScroll: true });
  }
}

let toastTimer;
function say(text) {
  $("toast").textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").textContent = ""), 7000);
}

async function load() {
  clearTimeout(timer);
  let changed = false;
  try {
    const r = demo ? null : await fetch("api/data");
    if (r && !r.ok) throw new Error();
    const fresh = demo ? data || demoData() : await r.json();
    const json = JSON.stringify(fresh);
    document.body.classList.remove("lost");
    if (json !== shownJson) { shownJson = json; data = fresh; changed = true; }
  } catch {
    document.body.classList.add("lost");
    $("state").replaceChildren(turning("top", ["No contact", "stop"]));
    $("line").textContent = "This screen is not connected to the agent.";
    $("facts").textContent = "What you see may be old. Open it again with \"open dashboard.bat\".";
    shownJson = "";
  }
  if (!demo) timer = setTimeout(load, data?.busy || data?.applier.running || Date.now() - pressedAt < 30000 ? 4000 : 60000);
  if (changed) draw();
}

async function press(what, fields) {
  if (/^(approve|retry|apply)$/.test(what)) pressedAt = Date.now();
  if (demo) { say(demoAct(what, fields)); return draw(); }
  try {
    const r = await fetch("act", { method: "POST", body: new URLSearchParams({ ...fields, do: what, token: data.token }) });
    if (r.status === 403) say("The screen was restarted, so that press was not saved. Press it again.");
    else if (r.ok || r.status === 503) say((await r.json()).note);
    else throw new Error();
  } catch { say("Not saved: the screen is not connected."); }
  load();
}

// ---------- demo only ----------

/* sample.js stores days and minutes before or after now, so the demo never goes stale. */
function demoData() {
  const d = structuredClone(demo), now = new Date();
  const day = (n) => (typeof n === "number" ? iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n)) : "");
  const clock = (ago) => { const t = new Date(now - ago * 6e4); return `${iso(t)} ${t.toTimeString().slice(0, 5)}`; };
  for (const k of ["today", "last_daily", "portal_read"]) d[k] = day(d[k]);
  d.last_tick = clock(d.last_tick);
  d.last_run.time = clock(d.last_run.time);
  d.open.forEach((j) => (j.deadline = day(j.deadline)));
  d.todo.forEach((x) => (x.due = day(x.due)));
  d.applied.forEach((a) => (a.date = day(a.date)));
  d.log = d.log.map(([ago, text]) => `${clock(ago)} ${text}`);
  d.found = d.open.splice(-2); // kept back for the Search now button
  return d;
}

function demoAct(what, { num, todo }) {
  const i = data.open.findIndex((j) => j.num === num);
  if (what === "approve" || what === "retry") {
    Object.assign(data.open[i], { approved: true, hold: "", holdKind: "" });
    if (!data.applier.running) demoSend(0);
    return "Approved. Sending it now (simulated in this demo).";
  }
  if (what === "sent") { demoApplied(data.open[i]); return "Recorded as applied."; }
  if (what === "pause") { data.auto.paused = true; return "Paused. Nothing is sent by itself."; }
  if (what === "resume") { data.auto.paused = false; demoAuto(); return "Running on its own again (simulated in this demo)."; }
  if (what === "apply") { demoSend(0); return "Applying (simulated in this demo)."; }
  if (what === "skip") { data.open.splice(i, 1); return `Skipped: ${num}`; }
  if (what === "done") { data.todo = data.todo.filter((x) => x.id !== todo); return "Marked done."; }
  data.busy = true;
  setTimeout(() => {
    const found = data.found.splice(0), t = new Date(), stamp = `${iso(t)} ${t.toTimeString().slice(0, 5)}`;
    data.busy = false;
    data.open = [...data.open, ...found].sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999"));
    data.last_run = { ...data.last_run, time: stamp, new: found.length };
    data.log = [`${stamp} judged ${found.length}, failed 0, still to judge 0`, ...data.log].slice(0, 10);
    if (found.length) opened = found[0].num;
    demoAuto();
    draw();
    say(found.length ? `Search finished: ${found.length} new matches on the board.` : "Search finished: nothing new this time.");
  }, 3200);
  return "Search started (simulated in this demo).";
}

/* The same pick as the real agent: the best strong match with nothing to check, up to the daily limit. */
function demoAuto() {
  const j = groups().strong.filter(canAuto).sort((a, b) => b.score - a.score)[0];
  if (!j || !autoLive() || data.auto.today >= data.auto.daily) return;
  Object.assign(j, { approved: true, auto: true });
  if (!data.applier.running) demoSend(0);
}

function demoApplied(j) {
  if (j.auto) data.auto.today++;
  const n = j.ask.replace(/,/g, "").match(/\d+/g).map(Number), mid = (n[0] + n[n.length - 1]) / 2;
  data.open = data.open.filter((x) => x !== j);
  data.applied.unshift({ title: j.title, company: j.company, date: data.today, ask: mid.toLocaleString("en"), link: j.link, score: j.score, reason: j.reason });
}

function demoSend(done) {
  const j = queued()[0];
  data.applier = j ? { state: "working", note: `Applying: ${j.title} at ${j.company}`, num: j.num, running: true }
    : { state: "idle", note: `Sent ${plural(done, "application")}.`, num: null, running: false };
  if (!j) { pressedAt = 0; return done && say(`Sent ${plural(done, "sample application")} (simulated).`); }
  setTimeout(() => { demoApplied(j); demoSend(done + 1); draw(); }, 3500);
}

// ---------- start ----------

$("pause").addEventListener("click", () => press(data.auto.paused ? "resume" : "pause", {}));
$("sendgo").addEventListener("click", () => press("apply", {}));

$("scan").addEventListener("click", () => data && !data.busy && press("scan", {}));
addEventListener("hashchange", () => {
  const before = view;
  readHash();
  if (!data || view === before) return;
  draw();
  $("keys").scrollIntoView({ block: "nearest", behavior: "instant" }); // a link low on the page must not open the new list halfway down
  if (document.activeElement === document.body) $("view").focus({ preventScroll: true });
});
document.addEventListener("visibilitychange", () => !document.hidden && !demo && load());
readHash();
load();
