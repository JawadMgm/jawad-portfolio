/* One screen, two sources: /api/data and /act on Mahir's PC, or window.SAMPLE (sample.js) in the public demo.
   Ad and to-do text is untrusted: it only ever reaches the page through text nodes (see el). */
"use strict";

const demo = window.SAMPLE;
const VIEWS = { home: "Overview", strong: "Good matches", approved: "Waiting to send", all: "Open jobs", applied: "Sent" };
const NEXT = 2, CLOSING = 6, SENT = 4; // how many jobs the overview shows
const notesShown = () => (matchMedia("(max-width: 519px)").matches ? 2 : 3); // in the Needs you box, before "Show all"
const $ = (id) => document.getElementById(id);
let data, shownJson, timer, pressedAt = 0, lost = false; // lost: no answer from dashboard.py
let opened, needsAll = false; // the row that is open

// ---------- small helpers ----------

function el(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...kids.flat(Infinity).filter((k) => k != null && k !== "" && k !== false));
  return node;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "#i-" + name);
  svg.setAttribute("class", "i");
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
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
const stamp = (t) => `${t.slice(0, 10) === data.today ? "today" : pretty(t.slice(0, 10))} at ${t.slice(11, 16)}`; // "2027-01-01 12:21"
const cap = (s) => s && s[0].toUpperCase() + s.slice(1);

// ---------- groups ----------

const isStrong = (j) => (j.score || 0) >= 7;
function groups(open) { // open: the jobs that are not in the Needs you box, so nothing shows twice
  return { strong: open.filter((j) => isStrong(j) && !j.approved), approved: open.filter((j) => j.approved), all: open, applied: data.applied };
}
const autoLive = () => data.auto.on && !data.auto.paused;
const queued = () => data.open.filter((j) => j.approved && !j.hold);
/* What the applier is doing. "working" without a running program means it died: the next check starts it again. */
function sending() {
  const a = data.applier, n = queued().length;
  if (a.state === "signin") return { mode: "ask", go: !a.running && "Sign in and apply" };
  if (a.running) return { mode: "on", note: a.note.replace(/^Applying: /, "") };
  if (n && Date.now() - pressedAt < 20000) return { mode: "on", note: "" };
  if (a.state === "error") return { mode: "ask", go: "Try sending again" };
  return { mode: n ? "wait" : "", n };
}
let view = "home";
function readHash() { // #how and #view are places on the page, not lists: they leave the list alone
  const h = location.hash.slice(1) || "home";
  if (Object.hasOwn(VIEWS, h)) view = h;
}

// ---------- one job ----------

/* The same rule as auto_approve() in jobbot.py, worked out by dashboard.py. */
const canAuto = (j) => !j.approved && (j.canAuto ?? (isStrong(j) && !j.checks.length));
const isSending = (j) => data.applier.running && data.applier.num === j.num;
const limitHit = () => data.auto.today >= data.auto.daily;
const lastDay = (j) => j.deadline === data.today;
/* [words on the pill, its colour] */
function stateOf(j) {
  if (isSending(j)) return ["Sending now", "teal"];
  if (j.approved) return j.hold ? ["On hold", "rust"] : ["Waiting to send", "teal"];
  if (isStrong(j) && j.checks.length) return ["Check first", "rust"];
  if (!canAuto(j) || !data.auto.on) return [isStrong(j) ? "You decide" : "Weaker match", ""];
  if (data.auto.paused) return ["Paused", ""];
  if (sending().mode === "ask") return [data.applier.state === "signin" ? "Waits for sign-in" : "Sending stopped", ""];
  if (lost || data.stale) return ["Gigsy is not running", ""];
  return !limitHit() ? ["Gigsy can apply", "teal"] : lastDay(j) ? ["Daily limit reached", "rust"] : ["Waits for tomorrow", ""];
}

/* "Apply now" and "Apply anyway" send a real application, so each button names its job. */
function jobActs(j) {
  const f = { num: j.num }, name = nameOf(j), open = link(j.link, "Read the ad", name), skip = act("skip", "Skip", f, null, name);
  if (isSending(j)) return [open]; // too late to skip: it is being sent
  if (!j.approved) return [act("approve", j.checks.length ? "Apply anyway" : "Apply now", f, "go", name), skip, open];
  if (!j.hold) return [skip, open];
  const again = act("retry", /^(checks|salary)$/.test(j.holdKind) ? "Apply anyway" : "Try again", f, "go", name);
  const sent = act("sent", "I applied", f, j.holdKind === "manual" ? "go" : null, name);
  return [...(j.holdKind === "manual" ? [sent] : /^(checks|salary)$/.test(j.holdKind) ? [again] : [again, sent]), skip, open];
}
const nameOf = (x) => `${x.title} at ${x.company}`;
const pill = ([text, colour]) => el("span", { class: "pill " + colour }, text);
const closes = (j) => cap(when(j.deadline, "closes"));
const why = (j) => [
  j.hold ? el("p", {}, el("b", {}, "On hold. "), j.hold) : null,
  (j.approved ? [] : j.checks).map((c) => el("p", {}, el("b", {}, "Check first: "), c)),
  j.reason ? el("p", {}, j.reason) : null];

/* A cream row. "more" is what opens under it; without it the row is not a button. */
function row(id, x, state, date, more) {
  const cells = [
    el("span", { class: "medal " + state[1] }, x.score == null ? icon("applied") : [el("b", {}, String(x.score)), el("small", {}, "/10")]),
    el("span", { class: "text" }, el("b", {}, x.title), el("span", {}, `${x.company}, Tk ${x.ask || "not shown"}`)),
    el("span", { class: "side" }, pill(state), el("span", {}, date))];
  if (!more) return el("li", {}, el("div", { class: "row" }, cells));
  const open = opened === id;
  return el("li", {},
    el("button", { type: "button", class: "row", "data-key": "row" + id, "aria-expanded": String(open), onclick: () => { opened = open ? null : id; draw(); } }, cells, icon("more")),
    open ? el("div", { class: "more" }, more()) : null);
}
const jobRow = (j) => row(j.num, j, stateOf(j), closes(j), () => [why(j), el("div", { class: "acts" }, jobActs(j))]);
const appliedRow = (a) => row(keyOf(a), a, ["Sent", "teal"], a.date === data.today ? "Today" : a.date && pretty(a.date),
  a.reason || a.link ? () => [a.reason ? el("p", {}, a.reason) : null, el("div", { class: "acts" }, link(a.link, "Read the ad", nameOf(a)))] : null);
const keyOf = (a) => `${a.title}|${a.company}|${a.date}`;
const list = (rows) => el("ul", { class: "sheet" }, rows);
const sentView = () => [
  ["Strong matches you applied to", data.applied.filter(isStrong), "None scored 7 or more yet."],
  ["Other applications", data.applied.filter((a) => !isStrong(a)), "None."],
].map(([title, rows, empty]) => section(`${title} (${rows.length})`, null, rows.length ? list(rows.map(appliedRow)) : el("p", { class: "empty" }, empty)));

function card(j) {
  const fit = el("progress", { max: 10, value: j.score || 0, "aria-label": "Fit with your CV" });
  return el("li", { class: "card" },
    el("div", { class: "text" }, el("h3", {}, j.title), el("p", {}, `${j.company}, Tk ${j.ask || "not shown"}`)),
    el("div", { class: "side" }, pill(stateOf(j)), el("span", {}, closes(j))),
    el("div", { class: "fit" }, fit, el("b", {}, `${j.score ?? "?"}/10 fit`)),
    el("div", { class: "why" }, why(j)),
    el("div", { class: "acts" }, jobActs(j)));
}

// ---------- the top, the menu and the status panel ----------

/* When the next search starts: the same rule as search_due() in jobbot.py, which is asked every 15 minutes. */
function nextSearch() {
  if (data.busy) return "now";
  const at = new Date((data.last_run?.time || "2000-01-01 00:00").replace(" ", "T")), report = new Date(data.today + "T00:00");
  at.setHours(at.getHours() + data.search_hours);
  report.setHours(data.daily_hour);
  const next = data.last_daily !== data.today && report < at ? report : at;
  return next <= new Date() ? "within 15 minutes" : `${iso(next) === data.today ? "today" : "tomorrow"} around ${next.toTimeString().slice(0, 5)}`;
}
const since = (n) => data.applied.filter((a) => a.date && -daysTo(a.date) <= n).length;

/* [big words, the sentence, is all well] */
function headline() {
  const s = sending(), a = data.auto, run = data.last_run;
  const last = run ? `last searched ${stamp(run.time)}` : "has not searched yet", next = data.stale ? "is not checking in now" : `${run ? "searches again" : "starts"} ${nextSearch()}`;
  const sent = `has sent ${since(0) ? plural(since(0), "application") : "nothing"} today`;
  if (lost) return ["No contact", "This screen cannot reach Gigsy, so what you see may be old.", false];
  if (s.mode === "ask") return data.applier.state === "signin"
    ? ["Sign-in needed", `Gigsy cannot send anything until you sign in to Bdjobs. It ${last}, ${next}, and ${sent}.`, false]
    : ["Sending stopped", `Gigsy is still looking for jobs, but sending has stopped. It ${last}, ${next}, and ${sent}.`, false];
  if (s.mode === "on") return ["Sending now", `Gigsy is sending ${s.note.includes(" at ") ? `your application for ${s.note}` : "your applications"}. It ${last}, ${next}, and ${sent}.`, true];
  if (data.busy) return ["Searching now", `Gigsy is reading and scoring new ads right now. It ${last}, and ${sent}.`, true];
  if (data.stale) return ["Not running", `Gigsy has gone quiet. It ${last}, and ${sent}.`, false];
  const wait = s.n ? ` ${plural(s.n, "job")} will go within 15 minutes.` : "";
  if (a.on && a.paused) return ["Sending paused", `Gigsy still looks for jobs, but sends only the ones you choose until you press Resume sending. It ${last}, ${next}, and ${sent}.${wait}`, true];
  return ["Looking for jobs", `Gigsy is looking for jobs for you${a.on ? "" : " and applies only to the ones you choose"}: it ${last}, ${next}, and ${sent}.${wait}`, true];
}

function drawTop(g) {
  const [big, line, well] = headline(), a = data.auto, s = sending();
  $("state").textContent = big;
  if ($("line").textContent !== line) $("line").textContent = line;
  $("power").className = "power " + (well ? "on" : "off");
  $("plate").textContent = pretty(data.today, { day: "numeric", month: "short", year: "numeric" });
  const quiet = lost || data.stale, short = (t) => cap(t.replace(/^today (at|around) /, ""));
  $("facts").replaceChildren(...[
    ["Gigsy", lost ? "No contact" : data.stale ? "Not running" : "On"],
    ["Last seen", data.last_tick ? short(stamp(data.last_tick)) : "Never"],
    ["Next search", quiet ? "Unknown" : short(nextSearch())],
    ["Sent on its own", !a.on ? "Off" : a.paused ? "Paused" : `${a.today} of ${a.daily} today`],
  ].map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))));
  $("sendgo").hidden = s.mode !== "wait";
  $("pause").hidden = !a.on;
  $("pause").textContent = a.paused ? "Resume sending" : "Pause sending";
  $("scan").hidden = false;
  $("scan").textContent = data.busy ? "Searching" : "Search now";
  $("scan").setAttribute("aria-disabled", data.busy);
  $("keys").replaceChildren(...Object.entries(VIEWS).map(([k, name]) =>
    el("a", { href: "#" + k, "data-key": "tab" + k, "aria-current": k === view && "page" }, icon(k), name, k === "home" ? null : el("span", { class: "n" }, String(g[k].length)))));
}

// ---------- the Needs you box ----------

const PROBLEMS = [ // what jobbot.py writes, in plain words
  [/^Bdjobs search failed/, "The last search could not read Bdjobs", "It tries again at the next search. If this stays, check the internet connection, then press Search now."],
  [/^LinkedIn tracking failed/, "LinkedIn emails could not be read", "Your job search goes on. It tries again at the next search."],
  [/^Claude could not judge (\d+)/, "Some ads could not be scored ($1)", "Gigsy tries them again at the next search. If this stays, check that Claude is signed in on this PC."],
  [/^(\d+) job\(s\) still waiting/, "Some ads are still waiting for a score ($1)", "They are scored at the next search. Press Search now to do it sooner."],
];
/* rank: sign-in, then trouble, then everything else by its date. */
function needs() {
  const out = [];
  const add = (rank, due, state, title, firm, text, acts, job) => out.push({ rank, due: due || "9999", job, node: el("li", { class: "note" },
    el("p", { class: "tag" }, pill(state), due ? el("span", {}, cap(when(due, job ? "closes" : "due"))) : null),
    el("h3", {}, title), firm ? el("p", { class: "firm" }, firm) : null, text, el("div", { class: "acts" }, acts)) });
  const trouble = (word, title, text, acts) => add(1, "", [word, "rust"], title, "", el("p", {}, text), acts);
  if (lost) trouble("No contact", "This screen cannot reach Gigsy", "Press Try again. If that does not help, close this page and open \"open dashboard.bat\" in the JobBot folder.", button("Try again", "reload", load, "go"));
  if (!data) return out;
  const a = data.applier, s = sending(), scan = (key) => data.busy ? null : button("Search now", key, () => press("scan", {}), "go");
  if (a.state === "signin") add(0, "", ["Signed out", "rust"], a.running ? "Sign in to Bdjobs in the Chrome window" : "Sign in to Bdjobs", "",
    el("p", {}, a.running ? "Gigsy opened its own Chrome window and is waiting there. Sending starts once you are in." : "Gigsy cannot send anything until you do. The button opens its Chrome window; sign in there and it sends what is waiting."),
    s.go && act("apply", s.go, {}, "go", "approved jobs"));
  else if (s.mode === "ask") trouble("Stopped", "Sending has stopped", `Something went wrong while applying (${a.note.match(/stopped: (\w+)/)?.[1] || "no reason given"}). Gigsy tries again within 15 minutes, or you can try now.`, act("apply", s.go, {}, "go", "approved jobs"));
  if (data.stale) trouble("Not running", "Gigsy has stopped checking in", `Last seen ${stamp(data.last_tick)}. Check that the PC is awake and signed in to Windows. If this stays, restart the PC.`, scan("scanstale"));
  if (data.late) trouble("Late", "Today's main search has not run", `It should have started after ${data.daily_hour}:00. Press Search now to run it.`, scan("scanlate"));
  for (const p of data.last_run?.problems || []) {
    const [match, title, text] = PROBLEMS.find(([m]) => m.test(p)) || [/^/, "The last search had a problem", p];
    trouble("Problem", title.replace("$1", p.match(match)[1]), text, scan("scan" + p));
  }
  for (const j of data.open.filter((x) => x.hold && !isSending(x))) add(2, j.deadline, stateOf(j), j.title, j.company, el("p", {}, j.hold), jobActs(j), j);
  for (const x of data.todo) add(2, x.due, ["To do", "teal"], x.text, "", el("p", {}, "Only you can do this one."), [act("done", "Done", { todo: x.id }, "go", x.text), link(x.link, "Open", x.text)]);
  // good matches Gigsy will not take by itself; ones it could take wait here only when it will not get to them in time
  for (const j of data.open.filter((x) => isStrong(x) && !x.approved && (!canAuto(x) || (x.deadline && daysTo(x.deadline) <= 3 && !(autoLive() && !(limitHit() && lastDay(x))))))) {
    add(2, j.deadline, stateOf(j), j.title, j.company, // "Apply anyway" covers the checks, so they must be in sight
      el("p", {}, `A ${j.score}/10 fit, asking Tk ${j.ask}. ` + (j.checks.length ? `Can you do this: ${j.checks.join("; ")}?` : canAuto(j) && autoLive() ? "Gigsy has sent its limit for today, and this closes today, so only you can still send it." : "Gigsy will not send this one by itself, so it is yours to choose.")), jobActs(j), j);
  }
  return out.sort((x, y) => x.rank - y.rank || x.due.localeCompare(y.due));
}

function drawBox(need) {
  const n = need.length, NOTES = notesShown(), few = n > NOTES + 1 && !needsAll, say = n ? `${plural(n, "thing needs", "things need")} you` : data ? "Nothing needs you" : "";
  $("count").hidden = !n;
  $("count").textContent = n;
  if ($("boxsay").textContent !== say) $("boxsay").textContent = say;
  if (!demo) document.title = (n ? `(${n}) ` : "") + "Gigsy";
  const extra = data && [!data.telegram && "phone alerts", !data.gmail && "LinkedIn tracking"].filter(Boolean).join(" and ");
  $("notes").replaceChildren(...[
    n ? el("ul", { class: "sheet" }, (few ? need.slice(0, NOTES) : need).map((x) => x.node))
      : el("div", { class: "note calm" }, el("h3", {}, "Nothing needs you"), el("p", {}, "Gigsy is getting on with it. When it needs an answer, a note shows up here.")),
    n > NOTES + 1 ? button(few ? `Show all ${n}` : "Show fewer", "needsall", () => { needsAll = !needsAll; draw(); }, "all") : null,
    extra ? el("p", { class: "extra" }, `Optional: ${extra} can still be connected. Ask Claude to set it up with you.`) : null,
  ].filter(Boolean));
}

// ---------- overview ----------

const LOG = [ // jobbot.log in plain words; anything else is shown as it is
  [/^(\d+) open jobs, (\d+) new titles.*/, (_, n, m) => `Read ${(+n).toLocaleString("en")} ads and found ${plural(+m, "new one")} worth a closer look.`],
  [/^judged (\d+), failed (\d+), still to judge (\d+)/, (_, n, f, left) => `Scored ${plural(+n, "ad")}.` + (+f ? ` ${f} could not be scored.` : "") + (+left ? ` ${left} still to score.` : "")],
  [/^LinkedIn emails: (\d+) new/, (_, n) => `Found ${plural(+n, "new LinkedIn email")}.`],
  [/^applied \d+ (.*), asked (\d+)$/, (_, job, n) => `Sent your application: ${job}, asking Tk ${(+n).toLocaleString("en")}.`],
  [/^held \d+ /, "Put on hold: "],
  [/^no Gmail app password.*/, "LinkedIn tracking is not connected, so it was skipped."],
  [/^Telegram is not set up.*/, "Phone reports are not connected, so none was sent."],
  [/^Bdjobs request failed.*/, "Bdjobs did not answer, so it tried again."],
  [/^another run is already going/, "A search was already running."],
  [/^applier stopped: /, "Sending stopped: "],
  [/^crashed: /, "Stopped by an error: "],
];
function plain(text) {
  const hit = LOG.find(([m]) => m.test(text));
  return hit ? text.replace(...hit) : text;
}

function journey(g) {
  const run = data.last_run, on = data.applier.running ? [3] : data.busy ? [0, 1, 2] : [];
  return el("ol", { class: "path" }, [
    ["find", "Found", run?.open != null ? `${plural(run.open, "ad")} read` : "No count yet"],
    ["check", "Checked", run?.new != null ? `${run.new} new ones kept` : "Against your rules"],
    ["strong", "Scored", plural(g.strong.length, "good match", "good matches")],
    ["applied", "Applied", `${since(0)} sent today`],
  ].map(([pic, name, text], i) => el("li", { class: on.includes(i) && "now" }, el("span", { class: "medal" }, icon(pic)), el("b", {}, name), el("span", {}, on.includes(i) ? "Working on it" : text))));
}

const section = (title, more, ...kids) => el("section", {}, el("div", { class: "head" }, el("h2", {}, title), more), kids);
const seeAll = (key, text) => el("a", { class: "all", href: "#" + key }, text);
function overview(g) {
  const ready = g.all.filter((j) => j.approved || canAuto(j)).sort((a, b) => isSending(b) - isSending(a) || b.approved - a.approved || b.score - a.score).slice(0, NEXT);
  const closing = g.all.filter((j) => !ready.includes(j)), soon = g.all.filter((j) => j.deadline && daysTo(j.deadline) <= 3).length;
  const tile = (key, n, text) => el("a", { class: "tile", href: "#" + key }, el("b", {}, n.toLocaleString("en")), el("span", {}, text));
  return [
    el("div", { class: "tiles" }, tile("all", g.all.length, "Open jobs"), tile("strong", g.strong.length, "Good matches"), tile("applied", g.applied.length, "Sent so far"), tile("all", soon, "Close in 3 days")),
    section("Next in line", null, ready.length ? el("ul", { class: "sheet cards" }, ready.map(card)) : el("p", { class: "empty" }, "Nothing is lined up. Good matches show here before Gigsy sends them.")),
    section("How a job moves", null, journey(g)),
    section("Closing soon", closing.length > CLOSING ? seeAll("all", `See all ${g.all.length}`) : null,
      closing.length ? list(closing.slice(0, CLOSING).map(jobRow)) : el("p", { class: "empty" }, ready.length ? "No other open jobs right now." : EMPTY.all)),
    section("Sent lately", data.applied.length > SENT ? seeAll("applied", `See all ${data.applied.length}`) : null,
      data.applied.length ? list(data.applied.slice(0, SENT).map(appliedRow)) : el("p", { class: "empty" }, EMPTY.applied),
      el("p", { class: "sum" }, `${since(7)} sent in the last 7 days, ${since(30)} in the last 30.` + (data.gmail ? ` ${data.linkedin}` : ""))),
    section("What Gigsy did", null, data.log.length ? el("ul", { class: "log" }, data.log.map((x) => el("li", {}, el("time", {}, cap(stamp(x))), el("span", {}, plain(x.slice(16).trim()))))) : el("p", { class: "empty" }, "Nothing yet.")),
  ];
}

// ---------- drawing and actions ----------

const EMPTY = {
  strong: "No good matches waiting. Press Search now, or look through Open jobs.",
  approved: "Nothing is waiting to be sent.",
  all: "No open jobs on the list. Press Search now to look for some.",
  applied: "Nothing sent yet.",
};

function draw() {
  const need = needs(), was = document.activeElement, key = was?.dataset?.key;
  const part = was?.closest(".box") || $("view"), sheets = () => [...part.querySelectorAll("ul.sheet")];
  const list0 = was?.closest("ul.sheet"), at = list0 && [sheets().indexOf(list0), [...list0.children].indexOf(was.closest("li"))];
  drawBox(need);
  if (data) {
    const g = groups(data.open.filter((j) => !need.some((n) => n.job === j))), v = view, boxed = groups(data.open)[v]?.length - g[v]?.length;
    drawTop(g);
    $("view").replaceChildren(...(v === "home" ? overview(g) : v === "applied" ? sentView() : [section(VIEWS[v], null,
      g[v].length ? list(g[v].map(jobRow)) : el("p", { class: "empty" }, EMPTY[v]),
      boxed ? el("p", { class: "sum" }, `${plural(boxed, "more job is", "more jobs are")} in the Needs you box.`) : "")]));
  } else if (lost) {
    $("state").textContent = "No contact";
    $("power").className = "power off";
    $("line").textContent = "This screen cannot reach Gigsy. The Needs you box says what to do.";
  }
  if (key && document.activeElement === document.body) { // redrawing removed the focused button: go to its copy, or the row now in its place
    const rows = at && sheets()[at[0]]?.children, next = rows?.[Math.min(at[1], rows.length - 1)];
    next?.setAttribute("tabindex", "-1");
    (document.querySelector(`[data-key="${CSS.escape(key)}"]`) || next || part).focus({ preventScroll: true });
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
    if (lost) { lost = false; changed = true; }
    if (json !== shownJson) { shownJson = json; data = fresh; changed = true; }
  } catch {
    lost = changed = true;
    shownJson = "";
  }
  if (!demo) timer = setTimeout(load, data?.busy || data?.applier.running || lost || Date.now() - pressedAt < 30000 ? 4000 : 60000);
  if (changed) draw();
}

async function press(what, fields) {
  if (/^(approve|retry|apply)$/.test(what)) pressedAt = Date.now();
  if (demo) { say(demoAct(what, fields)); return draw(); }
  try {
    const r = await fetch("act", { method: "POST", body: new URLSearchParams({ ...fields, do: what, token: data.token }) });
    if (r.status === 403) say("Gigsy restarted, so that press was not saved. Press it again.");
    else if (r.ok || r.status === 503) say((await r.json()).note);
    else throw new Error();
  } catch { say("Not saved: this screen cannot reach Gigsy. The Needs you box says what to do."); }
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
    return "Sending it now (pretend, in this demo).";
  }
  if (what === "sent") { demoApplied(data.open[i]); return "Marked as sent."; }
  if (what === "pause") { data.auto.paused = true; return "Paused. Nothing goes by itself now."; }
  if (what === "resume") { data.auto.paused = false; demoAuto(); return "Sending by itself again (pretend, in this demo)."; }
  if (what === "apply") { demoSend(0); return "Sending (pretend, in this demo)."; }
  if (what === "skip") { data.open.splice(i, 1); return "Skipped."; }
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
    say(found.length ? `Search finished: ${found.length} new jobs on the list.` : "Search finished: nothing new this time.");
  }, 3200);
  return "Search started (pretend, in this demo).";
}

/* The same pick as the real agent: the best strong match with nothing to check, up to the daily limit. */
function demoAuto() {
  const j = groups(data.open).strong.filter(canAuto).sort((a, b) => b.score - a.score)[0];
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
  if (!j) { pressedAt = 0; return done && say(`Sent ${plural(done, "sample application")} (pretend).`); }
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
  $("state").scrollIntoView({ block: "nearest", behavior: "instant" }); // a link low on the page must not open the new list halfway down
  if (document.activeElement === document.body) $("view").focus({ preventScroll: true });
});
document.addEventListener("visibilitychange", () => !document.hidden && !demo && load());
readHash();
load();
