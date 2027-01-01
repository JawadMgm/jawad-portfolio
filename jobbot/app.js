/* One screen, two sources: /api/data and /act on Mahir's PC, or window.SAMPLE (sample.js) in the public demo.
   Ad and to-do text is untrusted: it only ever reaches the page through text nodes (see el). */
"use strict";

const demo = window.SAMPLE;
const VIEWS = { home: "Overview", strong: "Strong matches", approved: "Approved", all: "All open", applied: "Applied" };
const SLOTS = 15; // the dial: today to 13 days ahead, then "later"
const $ = (id) => document.getElementById(id);
let data, shownJson, tuned, timer, pressedAt = 0;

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
  if (n) return { mode: "", head: `${n} queued to send`, note: "They go out at the next check, within 15 minutes.", go: "Send now" };
  return { mode: "", head: "Ready to apply", note: `${autoLive() ? "Strong matches go out by themselves." : "Approve a job and it is sent for you."} ${a.state === "idle" && a.note ? "Last time: " + a.note : ""}` };
}
let view = "home";
function readHash() { // #how and #view are places on the page, not lists: they leave the list alone
  const h = location.hash.slice(1) || "home";
  if (Object.hasOwn(VIEWS, h)) view = h;
}

// ---------- the radio ----------

function drawRadio(g) {
  const a = data.auto;
  $("head").textContent = data.busy ? "Searching and scoring jobs now" : data.stale ? "Not checking in"
    : !a.on ? "Waiting for your approval" : a.paused ? "Paused" : "Running on its own";
  $("lamp").className = "lamp" + (data.busy ? " busy" : data.stale || (a.on && a.paused) ? " off" : "");
  $("mode").textContent = !a.on ? "It applies only to jobs you approve."
    : a.paused ? "It picks nothing by itself until you press Resume. Jobs already approved still go."
    : `Sends matches of ${a.score}+ by itself, up to ${a.daily} a day. ${a.today} sent today.`;
  $("pause").hidden = !a.on;
  $("pause").textContent = a.paused ? "Resume" : "Pause";
  $("pause").setAttribute("aria-label", `${a.paused ? "Resume" : "Pause"} applying by itself`);
  const run = data.last_run;
  const facts = [`Searches every ${data.search_hours} hours, day and night, while the PC is on.`];
  if (data.last_tick) facts.push(`Last check-in ${data.last_tick}.`);
  if (run) facts.push(`Last search ${run.time}` + (run.open == null ? "." : `: ${plural(run.open, "listing")} scanned, ${run.new} new to look at.`));
  else facts.push(`Last daily search: ${data.last_daily || "never"}.`);
  $("facts").textContent = facts.join(" ");
  $("scan").textContent = data.busy ? "Searching" : "Search now";
  $("scan").setAttribute("aria-disabled", data.busy);

  const s = sending();
  $("sender").className = "sender " + s.mode;
  for (const [id, text] of [["sendhead", s.head], ["sendnote", s.note]]) if ($(id).textContent !== text) $(id).textContent = text;
  $("sendgo").hidden = !s.go;
  $("sendgo").textContent = s.go || "";

  $("keys").replaceChildren(...Object.entries(VIEWS).map(([k, name]) =>
    el("a", { href: "#" + k, "data-key": "tab" + k, "aria-current": k === view && "page" },
      name, k === "home" ? null : el("span", { class: "count" }, String(g[k].length)))));

  $("tuner").hidden = view !== "home";
  drawDial();
}

function slotOf(j) {
  if (!j.deadline) return SLOTS - 1;
  return Math.max(0, Math.min(daysTo(j.deadline), SLOTS - 1));
}

function drawDial() {
  const jobs = data.open, bySlot = {};
  jobs.forEach((j) => (bySlot[slotOf(j)] ||= []).push(j));
  $("marks").replaceChildren(...jobs.map((j) => {
    const mates = bySlot[slotOf(j)];
    j.x = ((slotOf(j) + 0.12 + 0.76 * (mates.indexOf(j) + 0.5) / mates.length) / SLOTS) * 100;
    const m = el("i", { class: j.approved ? (j.hold ? "ok held" : "ok") : isStrong(j) ? "strong" : null });
    m.style.left = j.x + "%";
    m.style.height = (j.score || 1) * 10 + "%";
    return m;
  }));
  $("days").replaceChildren(...Array.from({ length: SLOTS }, (_, n) => {
    const d = new Date(data.today + "T00:00");
    d.setDate(d.getDate() + n);
    const last = n === SLOTS - 1;
    return el("span", { class: d.getDay() === 5 && !last ? "friday" : null },
      n === 0 ? "Today" : last ? "Later" : el("b", {}, d.toLocaleDateString("en-GB", { weekday: "short" })), n && !last ? String(d.getDate()) : null);
  }));
  $("tune").max = Math.max(0, jobs.length - 1);
  $("tune").disabled = !jobs.length;
  let i = jobs.findIndex((j) => j.num === tuned);
  if (i < 0) i = Math.max(0, jobs.findIndex((j) => isStrong(j) && !j.approved));
  tuneTo(i);
}

function tuneTo(i) {
  const j = data.open[i], box = $("tuned");
  $("tune").value = i;
  $("needle").hidden = !j;
  if (!j) {
    $("tunelabel").textContent = "No open jobs to tune to";
    return box.replaceChildren(el("p", {}, "Nothing on the dial yet. Press Search now to look for jobs."));
  }
  tuned = j.num;
  $("glass").style.setProperty("--x", j.x); // moves the needle and the lamp behind it
  $("tune").setAttribute("aria-valuetext", `${j.title} at ${j.company}, match ${j.score ?? "unknown"} of 10, ${when(j.deadline, "closes")}`);
  $("tunelabel").textContent = `Tuning wheel: job ${i + 1} of ${data.open.length}, soonest first`;
  box.replaceChildren(...jobBody(j, "h2", "dial"));
}

// ---------- jobs ----------

function signal(score) {
  const bars = Array.from({ length: 10 }, (_, n) => el("i", { class: n < (score || 0) ? "lit" : null }));
  return el("div", { class: "signal" }, el("span", { class: "bars", "aria-hidden": "true" }, bars),
    el("span", {}, el("b", {}, String(score ?? "?")), " of 10 match"));
}

const isSending = (j) => data.applier.running && data.applier.num === j.num;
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

function jobBody(j, h, where) {
  const name = `${j.title} at ${j.company}`, soon = j.deadline && daysTo(j.deadline) <= 1;
  const key = (b) => (b?.dataset.key && (b.dataset.key = where + b.dataset.key), b);
  return [
    signal(j.score),
    el("div", { class: "about" },
      el(h, {}, j.title), el("p", { class: "firm" }, j.company),
      el("p", { class: "terms" }, el("span", { class: soon ? "soon" : null }, cap(when(j.deadline, "closes"))),
        el("span", {}, `Ask Tk ${j.ask || "?"}`),
        j.approved && !j.hold ? el("span", { class: isSending(j) ? "tell now" : "tell" }, isSending(j) ? "Applying now" : "Queued") : null),
      j.reason ? el("p", {}, j.reason) : null,
      (j.approved ? [] : j.checks).map((c) => el("p", { class: "check" }, el("b", {}, "Check first: "), c)),
      j.hold ? el("p", { class: "hold" }, el("b", {}, "On hold. "), j.hold) : null),
    el("div", { class: "acts" }, jobActs(j, name).map(key)),
  ];
}

const jobRow = (j) => el("li", { class: "job" }, ...jobBody(j, "h3", "list"));
const appliedRow = (a) => el("li", { class: "job sent" },
  el("p", { class: "stamp" }, el("b", {}, a.date ? pretty(a.date) : "?"), " applied"),
  el("div", { class: "about" }, el("h3", {}, a.title), el("p", { class: "firm" }, a.company),
    el("p", { class: "terms" }, el("span", {}, `Asked Tk ${a.ask || "?"}`), a.score == null ? null : el("span", {}, `Match ${a.score} of 10`)),
    a.reason ? el("p", {}, a.reason) : null),
  el("div", { class: "acts" }, link(a.link, "Open ad", `${a.title} at ${a.company}`)));

// ---------- overview ----------

const row = (text, sub, acts, urgent) => el("li", { class: "item" },
  el("div", {}, el("p", { class: "what" }, text), sub ? el("p", { class: "sub" }, urgent && typeof sub === "string" ? el("b", { class: "soon" }, sub) : sub) : null),
  el("div", { class: "acts" }, acts));

function needs(g) {
  const out = [], s = sending();
  if (s.mode === "ask") out.push(row(s.head, s.note, s.go && act("apply", s.go, {}, "go", "approved jobs"), true));
  for (const j of data.open.filter((x) => x.hold)) {
    const name = `${j.title} at ${j.company}`;
    out.push(row(name, [el("b", { class: "soon" }, "On hold. "), j.hold], jobActs(j, name)));
  }
  const todo = [...data.todo].sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  for (const x of todo) {
    out.push(row(x.text, cap(when(x.due, "due")),
      [act("done", "Done", { todo: x.id }, null, x.text), link(x.link, "Open", x.text)], x.due && daysTo(x.due) <= 1));
  }
  const closing = g.strong.filter((j) => j.deadline && daysTo(j.deadline) <= 3);
  for (const j of closing.slice(0, 6)) {
    const name = `${j.title} at ${j.company}`;
    out.push(row(name, [el("b", { class: "soon" }, `${cap(when(j.deadline, "closes"))}.`), ` Match ${j.score} of 10, ask Tk ${j.ask}.`,
      j.checks.length ? ` Check first: ${j.checks.join("; ")}.` : ""], // "Apply anyway" covers these, so they must be in sight
      jobActs(j, name), true));
  }
  if (closing.length > 6) {
    out.push(row(`${closing.length - 6} more strong matches close within 3 days`, "", el("a", { href: "#strong" }, "See them")));
  }
  for (const p of data.last_run?.problems || []) out.push(row("The last search had a problem", p, null, true));
  if (data.late) out.push(row("Today's report has not run yet", "Press Search now.", null, true));
  if (!data.telegram) {
    out.push(row("Connect Telegram to get daily, weekly and monthly updates on your phone",
      "Put your bot token in JobBot/secrets.json, message the bot, then run: python jobbot.py setup"));
  }
  if (!data.gmail) out.push(row("Connect Gmail so LinkedIn applications are tracked", "Put a Gmail app password in JobBot/secrets.json."));
  return out;
}

/* The speaker: one column of holes per day, one filled hole per application. */
function speaker() {
  const perDay = Array.from({ length: 30 }, (_, n) => data.applied.filter((a) => a.date && -daysTo(a.date) === 29 - n).length);
  const rows = Math.max(6, ...perDay), total = perDay.reduce((a, b) => a + b);
  const start = new Date(data.today + "T00:00");
  start.setDate(start.getDate() - 29);
  return el("figure", { class: "speaker" },
    el("div", { class: "holes", role: "img", "aria-label": `${plural(total, "application")} over the last 30 days, busiest day ${Math.max(...perDay)}` },
      perDay.map((n) => el("span", {}, Array.from({ length: rows }, (_, r) => el("i", { class: rows - r <= n ? "lit" : null }))))),
    el("figcaption", {}, el("span", {}, pretty(iso(start))), el("span", {}, "One filled hole is one application"), el("span", {}, "Today")));
}

function overview(g) {
  const since = (n) => data.applied.filter((a) => a.date && -daysTo(a.date) <= n).length;
  const need = needs(g);
  const go = (to, label) => el("a", { href: "#" + to }, label);
  return [
    el("div", { class: "two" },
      el("section", {}, el("h2", {}, `Needs you (${need.length})`),
        need.length ? el("ul", { class: "sheet" }, need) : el("p", { class: "sheet empty" }, "Nothing needs you right now.")),
      el("section", {}, el("h2", {}, "Left to do"), el("ul", { class: "sheet" },
        row(plural(g.strong.length, "strong match", "strong matches") + " waiting", autoLive() ? `The agent takes the best, up to ${data.auto.daily} a day. Approve sends one now.` : "Approve sends the application. Skip drops the job.", go("strong", "Review")),
        row(`${queued().length} approved and queued to send`, "The agent sends these by itself, one after another.", go("approved", "See")),
        row(plural(g.all.length, "open job") + " on your list", "Everything that passed your rules.", go("all", "See all"))),
      el("h2", {}, "Recent activity"),
      el("ul", { class: "log" }, data.log.length ? data.log.map((x) => el("li", {}, x)) : el("li", {}, "No activity yet.")))),
    el("section", { class: "done" }, el("h2", {}, "Done"),
      el("div", { class: "two" },
        el("div", {},
          el("dl", { class: "counts" }, [[since(0), "today"], [since(7), "last 7 days"], [since(30), "last 30 days"], [data.applied.length, "in all"]]
            .map(([n, label]) => el("div", {}, el("dt", {}, label), el("dd", {}, String(n))))),
          el("p", { class: "sub" }, `${data.linkedin} Bdjobs applied list last read ${data.portal_read || "never"}.`)),
        speaker()),
      el("ul", { class: "sheet recent" }, data.applied.length
        ? data.applied.slice(0, 8).map((a) => row(`${a.title} at ${a.company}`, `Applied ${a.date ? pretty(a.date) : "?"}, asked Tk ${a.ask || "?"}`))
        : el("li", { class: "item" }, "Nothing applied yet."))),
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
  drawRadio(g);
  $("view").replaceChildren(...(v === "home" ? overview(g) : [
    el("h2", {}, `${VIEWS[v]} (${g[v].length})`),
    g[v].length ? el("ul", { class: "sheet" }, g[v].map(v === "applied" ? appliedRow : jobRow)) : el("p", { class: "sheet empty" }, EMPTY[v]),
  ]));
  if (key && document.activeElement === document.body) { // redrawing removed the focused button: go to its copy, or the row now in its place
    const rows = at && sheets()[at[0]]?.children, next = rows?.[Math.min(at[1], rows.length - 1)];
    next?.setAttribute("tabindex", "-1");
    (document.querySelector(`[data-key="${key}"]`) || (key.startsWith("dial") ? $("tune") : next || $("view"))).focus({ preventScroll: true });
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
    $("head").textContent = "Screen is not connected";
    $("lamp").className = "lamp off";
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
    if (found.length) tuned = found[0].num;
    demoAuto();
    draw();
    say(found.length ? `Search finished: ${found.length} new matches on the dial.` : "Search finished: nothing new this time.");
  }, 3200);
  return "Search started (simulated in this demo).";
}

/* The same pick as the real agent: the best strong match with nothing to check, up to the daily limit. */
function demoAuto() {
  const j = groups().strong.filter((x) => !x.checks.length).sort((a, b) => b.score - a.score)[0];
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
$("tune").addEventListener("input", (e) => tuneTo(+e.target.value));
$("glass").addEventListener("click", (e) => {
  if (!data?.open.length) return;
  const box = $("marks").getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * 100;
  tuneTo(data.open.reduce((best, j, i) => (Math.abs(j.x - x) < Math.abs(data.open[best].x - x) ? i : best), 0));
});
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
