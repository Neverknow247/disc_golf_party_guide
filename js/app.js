/* Disc Golf Party - Player Guide
   Plain JS, no libraries. All text from guide.json goes through textContent. */
(function () {
  "use strict";

  var CFG = window.GUIDE_CONFIG || {};
  var FEEDBACK_URL = (CFG.FEEDBACK_URL || "").trim();
  var DATA = null;
  var FT_PER_M = 3.28084;
  var NAME_KEY = "dgp_guide_name";
  var LAST_SEND_KEY = "dgp_guide_last_send";
  var SEND_GAP_MS = 10000;
  var LIMITS = { why: 1000, details: 2000, name: 40, title: 120, titleMin: 3 };

  var CATEGORIES = ["Putter", "Approach", "Midrange", "Fairway", "Distance"];
  var STABILITIES = ["Understable", "Stable", "Overstable"];
  var REQUEST_TYPES = [
    ["feature", "Feature"],
    ["disc", "Disc"],
    ["hole type", "Hole type"],
    ["course", "Course"],
    ["other", "Other"]
  ];

  var main = document.getElementById("main");
  var modal = document.getElementById("modal");
  var modalBody = document.getElementById("modal-body");

  // Filter state for the Discs page survives page changes.
  var discState = { brand: "all", type: "all", stab: "all", q: "", sort: "speed", desc: false };
  var lastPage = null;
  var modalFromApp = false;
  var firstRender = true;

  /* ---------- helpers ---------- */

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k.slice(0, 2) === "on" && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "style" && typeof v === "object") {
          for (var s in v) if (Object.prototype.hasOwnProperty.call(v, s)) el.style.setProperty(s, v[s]);
        } else if (v === true) el.setAttribute(k, "");
        else el.setAttribute(k, String(v));
      }
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(el, c); }); return; }
    if (typeof child === "string" || typeof child === "number") el.appendChild(document.createTextNode(String(child)));
    else el.appendChild(child);
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

  function safeColor(c) { return typeof c === "string" && /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : null; }
  function safeImg(p) { return typeof p === "string" && /^img\/[A-Za-z0-9_\/.-]+\.(png|jpg|jpeg|webp)$/.test(p) ? p : null; }

  function fmtNum(n) {
    if (typeof n !== "number" || isNaN(n)) return "";
    if (Object.is(n, -0) || n === 0) return "0";
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  }
  function fmtSigned(n) {
    if (!n) return "0";
    return (n > 0 ? "+" : "") + fmtNum(n);
  }
  function fmtLen(m) {
    var ft = Math.round(m * FT_PER_M);
    return ft + " ft (" + fmtNum(Math.round(m * 10) / 10) + " m)";
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function currency() { return DATA.currency || "Birdie Bucks"; }

  function discById(id) {
    for (var i = 0; i < DATA.discs.length; i++) if (DATA.discs[i].id === id) return DATA.discs[i];
    return null;
  }
  function discByName(name) {
    for (var i = 0; i < DATA.discs.length; i++) if (DATA.discs[i].name === name) return DATA.discs[i];
    return null;
  }
  function brandById(id) {
    for (var i = 0; i < DATA.brands.length; i++) if (DATA.brands[i].id === id) return DATA.brands[i];
    return null;
  }
  function courseById(id) {
    for (var i = 0; i < DATA.courses.length; i++) if (DATA.courses[i].id === id) return DATA.courses[i];
    return null;
  }
  function tierByKey(k) {
    var t = (DATA.looks && DATA.looks.tiers) || [];
    for (var i = 0; i < t.length; i++) if (t[i].key === k) return t[i];
    return null;
  }

  function stabClass(s) { return "chip chip-" + String(s || "").toLowerCase(); }

  function flightList(d, changed) {
    var keys = [["speed", "Speed"], ["glide", "Glide"], ["turn", "Turn"], ["fade", "Fade"]];
    return h("ul", { class: "flight", "aria-label": "Flight numbers" },
      keys.map(function (k) {
        return h("li", { class: changed && changed[k[0]] ? "changed" : null },
          h("span", { class: "n", text: fmtNum(d[k[0]]) }),
          h("span", { class: "k", text: k[1] }));
      }));
  }

  function priceNode(d) {
    if (d.starter) return h("span", { class: "disc-price", text: "Starter" });
    return h("span", { class: "disc-price" }, fmtNum(d.price) + " ", h("span", { class: "cur", text: currency() }));
  }

  function discImg(src, alt, eager) {
    var s = safeImg(src);
    return h("span", { class: "disc-pic" },
      s ? h("img", { src: s, alt: alt, width: 520, height: 312, loading: eager ? "eager" : "lazy", decoding: "async" }) : null);
  }

  // Link a reward / gift name to its disc when it is one.
  function rewardNodes(names) {
    var out = [];
    names.forEach(function (n, i) {
      if (i) out.push(", ");
      var d = discByName(n);
      out.push(d ? h("a", { href: "#/discs/" + encodeURIComponent(d.id), text: n }) : n);
    });
    return out;
  }

  /* ---------- feedback ---------- */

  function lastSend() {
    var t = 0;
    try { t = parseInt(localStorage.getItem(LAST_SEND_KEY) || "0", 10) || 0; } catch (e) { /* storage off */ }
    return Math.max(t, lastSend.mem || 0);
  }
  function markSend() {
    lastSend.mem = Date.now();
    try { localStorage.setItem(LAST_SEND_KEY, String(lastSend.mem)); } catch (e) { /* storage off */ }
  }
  function savedName() {
    try { return localStorage.getItem(NAME_KEY) || ""; } catch (e) { return ""; }
  }
  function saveName(v) {
    try { localStorage.setItem(NAME_KEY, v); } catch (e) { /* storage off */ }
  }

  // Same junk checks as the server: no tags, at most one link.
  function looksLikeJunk(text) {
    if (/<\s*\/?\s*(script|a|iframe)\b/i.test(text)) return true;
    var links = text.match(/(https?:\/\/|www\.)/gi);
    return !!(links && links.length > 1);
  }

  function sendFields(fields) {
    return fetch(FEEDBACK_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields)
    });
  }

  function baseFields() {
    return {
      kind: "", item_type: "", item_id: "", item_name: "", vote: "", why: "",
      request_type: "", title: "", details: "", name: "",
      game_version: DATA.game_version || "", page: location.hash || "#/", website: ""
    };
  }

  function counted(textarea, max) {
    var c = h("div", { class: "counter", "aria-live": "off" });
    function upd() { c.textContent = textarea.value.length + " / " + max; }
    textarea.addEventListener("input", upd);
    upd();
    return { node: c, update: upd };
  }

  var uid = 0;
  function nextId(p) { uid += 1; return p + "-" + uid; }

  function nameField() {
    var id = nextId("fb-name");
    var input = h("input", { type: "text", id: id, name: "name", maxlength: LIMITS.name, autocomplete: "nickname", placeholder: "Shown with your note" });
    input.value = savedName();
    return { node: h("div", { class: "field" }, h("label", { for: id, text: "Your name (optional)" }), input), input: input };
  }

  function honeypot() {
    var id = nextId("fb-web");
    var input = h("input", { type: "text", id: id, name: "website", tabindex: "-1", autocomplete: "off" });
    return { node: h("div", { class: "hp", "aria-hidden": "true" }, h("label", { for: id, text: "Website" }), input), input: input };
  }

  // Wires the shared submit flow: rate limit, send, status.
  function submitFlow(form, button, status, collect, onDone) {
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!FEEDBACK_URL) return;
      status.className = "fb-status";
      var fields = collect();
      if (!fields) return;
      var wait = SEND_GAP_MS - (Date.now() - lastSend());
      if (wait > 0) {
        status.className = "fb-status err";
        status.textContent = "Please wait " + Math.ceil(wait / 1000) + " s before sending again.";
        return;
      }
      button.disabled = true;
      status.textContent = "Sending...";
      markSend();
      sendFields(fields).then(function () {
        status.className = "fb-status ok";
        status.textContent = "Thanks, sent!";
        saveName(fields.name || "");
        var others = document.querySelectorAll("input[name='name']");
        for (var i = 0; i < others.length; i++) if (!others[i].value) others[i].value = fields.name || "";
        button.textContent = "Send";
        button.disabled = false;
        onDone();
      }, function () {
        status.className = "fb-status err";
        status.textContent = "Couldn't send. Check your connection and try again.";
        button.textContent = "Retry";
        button.disabled = false;
        lastSend.mem = 0;
        try { localStorage.removeItem(LAST_SEND_KEY); } catch (e) { /* storage off */ }
      });
    });
  }

  function offNote() { return FEEDBACK_URL ? null : h("p", { class: "fb-off", text: "Feedback isn't switched on yet" }); }

  function feedbackWidget(item) {
    var off = !FEEDBACK_URL;
    var vote = "";
    var form = h("form", { class: "fb", novalidate: true, "data-off": off ? "true" : "false" });
    var fs = h("fieldset", { disabled: off });
    var legendText = "What do you think of " + item.label + "?";
    var likeBtn = h("button", { type: "button", class: "btn vote-btn vote-like", "aria-pressed": "false" }, "👍 Like");
    var dislikeBtn = h("button", { type: "button", class: "btn vote-btn vote-dislike", "aria-pressed": "false" }, "👎 Dislike");
    function setVote(v) {
      vote = vote === v ? "" : v;
      likeBtn.setAttribute("aria-pressed", vote === "like" ? "true" : "false");
      dislikeBtn.setAttribute("aria-pressed", vote === "dislike" ? "true" : "false");
    }
    likeBtn.addEventListener("click", function () { setVote("like"); });
    dislikeBtn.addEventListener("click", function () { setVote("dislike"); });

    var whyId = nextId("fb-why");
    var why = h("textarea", { id: whyId, name: "why", maxlength: LIMITS.why, rows: 3, placeholder: "What works, what doesn't? (no links please)" });
    var whyCount = counted(why, LIMITS.why);
    var nm = nameField();
    var hp = honeypot();
    var send = h("button", { type: "submit", class: "btn btn-primary", text: "Send" });
    var status = h("p", { class: "fb-status", role: "status", "aria-live": "polite" });

    append(fs, [
      h("legend", { text: legendText }),
      offNote(),
      h("div", { class: "vote-row", role: "group", "aria-label": "Your vote" }, likeBtn, dislikeBtn),
      h("div", { class: "field" }, h("label", { for: whyId, text: "Why?" }), why, whyCount.node),
      nm.node,
      hp.node,
      h("div", { class: "fb-actions" }, send, status)
    ]);
    form.appendChild(fs);

    submitFlow(form, send, status, function () {
      if (!vote) {
        status.className = "fb-status err";
        status.textContent = "Pick Like or Dislike first.";
        likeBtn.focus();
        return null;
      }
      var whyText = why.value.trim().slice(0, LIMITS.why);
      if (looksLikeJunk(whyText)) {
        status.className = "fb-status err";
        status.textContent = "Please leave out links and HTML tags.";
        return null;
      }
      var name = nm.input.value.trim().slice(0, LIMITS.name);
      var f = baseFields();
      f.kind = "review";
      f.item_type = item.type;
      f.item_id = item.id;
      f.item_name = item.name;
      f.vote = vote;
      f.why = whyText;
      f.name = name;
      f.website = hp.input.value;
      return f;
    }, function () {
      why.value = "";
      whyCount.update();
      vote = "x";
      setVote("x");
    });
    return form;
  }

  function requestForm() {
    var off = !FEEDBACK_URL;
    var form = h("form", { class: "fb", novalidate: true, "data-off": off ? "true" : "false" });
    var fs = h("fieldset", { disabled: off });
    var typeId = nextId("rq-type"), titleId = nextId("rq-title"), detId = nextId("rq-details");
    var type = h("select", { id: typeId, name: "request_type" },
      REQUEST_TYPES.map(function (t) { return h("option", { value: t[0], text: t[1] }); }));
    var title = h("input", { type: "text", id: titleId, name: "title", maxlength: LIMITS.title, minlength: LIMITS.titleMin, required: true, placeholder: "In a few words" });
    var details = h("textarea", { id: detId, name: "details", maxlength: LIMITS.details, rows: 6, placeholder: "Tell us more: what, where, and why you'd like it (no links please)" });
    var detCount = counted(details, LIMITS.details);
    var nm = nameField();
    var hp = honeypot();
    var send = h("button", { type: "submit", class: "btn btn-primary", text: "Send request" });
    var status = h("p", { class: "fb-status", role: "status", "aria-live": "polite" });

    append(fs, [
      h("legend", { text: "Make a request" }),
      offNote(),
      h("div", { class: "field" }, h("label", { for: typeId, text: "Type" }), type),
      h("div", { class: "field" }, h("label", { for: titleId, text: "Short title" }), title),
      h("div", { class: "field" }, h("label", { for: detId, text: "Details" }), details, detCount.node),
      nm.node,
      hp.node,
      h("div", { class: "fb-actions" }, send, status)
    ]);
    form.appendChild(fs);

    submitFlow(form, send, status, function () {
      var t = title.value.trim().slice(0, LIMITS.title);
      if (t.length < LIMITS.titleMin) {
        status.className = "fb-status err";
        status.textContent = "Give your request a short title (at least " + LIMITS.titleMin + " characters).";
        title.focus();
        return null;
      }
      var d = details.value.trim().slice(0, LIMITS.details);
      if (looksLikeJunk(t) || looksLikeJunk(d)) {
        status.className = "fb-status err";
        status.textContent = "Please leave out links and HTML tags.";
        return null;
      }
      var name = nm.input.value.trim().slice(0, LIMITS.name);
      var f = baseFields();
      f.kind = "request";
      f.request_type = type.value;
      f.title = t;
      f.details = d;
      f.name = name;
      f.website = hp.input.value;
      return f;
    }, function () {
      title.value = "";
      details.value = "";
      detCount.update();
    });
    return form;
  }

  /* ---------- modal ---------- */

  function openModal(content, titleText) {
    clear(modalBody);
    append(modalBody, content);
    if (titleText) modal.setAttribute("aria-label", titleText);
    if (!modal.open) {
      if (typeof modal.showModal === "function") modal.showModal();
      else modal.setAttribute("open", "");
    }
    var inner = modal.querySelector(".modal-inner");
    if (inner) inner.scrollTop = 0;
  }
  function closeModal() {
    if (!modal.open) return;
    if (typeof modal.close === "function") modal.close();
    else { modal.removeAttribute("open"); onModalClosed(); }
  }
  function onModalClosed() {
    clear(modalBody);
    modal.classList.remove("modal-reveal");
    var r = parseRoute();
    if (r.page === "discs" && r.id) {
      if (modalFromApp) { modalFromApp = false; history.back(); }
      else history.replaceState(null, "", "#/discs");
    }
  }
  document.getElementById("modal-close").addEventListener("click", closeModal);
  modal.addEventListener("close", onModalClosed);
  modal.addEventListener("click", function (ev) { if (ev.target === modal) closeModal(); });

  /* ---------- pages ---------- */

  function pageHead(title, lead) {
    return [h("h1", { tabindex: "-1", text: title }), lead ? h("p", { class: "lead", text: lead }) : null];
  }

  // A pick that changes once a week and is the same for everyone that week.
  function weekPick(list, salt) {
    if (!list.length) return null;
    var wk = Math.floor(Date.now() / (7 * 24 * 3600 * 1000)) + (salt || 0);
    return list[((wk % list.length) + list.length) % list.length];
  }

  var ROOM_DOORS = [
    ["#/discs", "Pro Shop", "Every disc and its flight, side-by-side compares, looks, wear and the dye studio.", "door-red"],
    ["#/courses", "Course Map", "Every course and hole card, and the story of each place.", "door-green"],
    ["#/howto", "Caddie Book", "How to play, how levels and skills work, every achievement.", "door-tan"],
    ["#/whatsnew", "The Board", "What's new, what's known, what's been asked for. Pin your own note.", "door-paper"],
    ["#/locals", "Locals", "The golfers you'll meet on the courses. Coming later.", "door-dark"]
  ];

  function renderHome() {
    var d = DATA;
    var out = [];
    var builds = Array.isArray(d.whats_new) ? d.whats_new : [];
    var latest = builds[0] && typeof builds[0] === "object" ? builds[0] : null;
    var news = [];
    if (latest && Array.isArray(latest.sections)) {
      latest.sections.forEach(function (sec) {
        (Array.isArray(sec.items) ? sec.items : []).forEach(function (it) {
          var t = typeof it === "string" ? it : String(it && it.text || "");
          if (t) news.push(t);
        });
      });
    }
    var when = "";
    if (latest && typeof latest.date === "string") {
      var dt = new Date(latest.date + "T12:00:00");
      if (!isNaN(dt.getTime())) when = dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    }

    var welcome = h("section", { class: "sign welcome" },
      latest ? h("span", { class: "sign-tag", text: "Latest build v" + String(latest.version || "?") + (when ? " · " + when : "") }) : null,
      h("h1", { tabindex: "-1", text: "Welcome to the clubhouse" }),
      h("p", { class: "lead", text: "Learn how the game works, study every hole and disc, read the stories behind the courses, and tell us what you think. Grab a seat; the scorecards are by the door." }),
      news.length ? [h("h2", { text: "New in this build" }),
        h("ul", { class: "dot-list" }, news.slice(0, 3).map(function (t) {
          var m = /^([^:.!?]{2,40}):\s*(.*)$/.exec(t);
          return h("li", {}, m ? [h("strong", { text: m[1] + ":" }), " " + (m[2].length > 110 ? m[2].slice(0, 107).replace(/\s+\S*$/, "") + "..." : m[2])] : t);
        }))] : null,
      h("a", { class: "btn btn-primary", href: "#/whatsnew", text: "Everything new, known and asked for" }));

    // Hole of the week: a mapped hole on a playable course.
    var holes = [];
    d.courses.forEach(function (c) {
      if (!c.playable || c.coming_soon) return;
      (c.holes || []).forEach(function (hole) { if (safeImg(hole.img)) holes.push({ c: c, hole: hole }); });
    });
    var hw = weekPick(holes, 0);
    var spot = weekPick(d.discs.filter(function (x) { return x.for_sale && safeImg(x.img); }), 3);
    var side = h("div", { class: "home-side" },
      hw ? h("a", { class: "sign sign-link week-hole", href: "#/courses/" + encodeURIComponent(hw.c.id) + "/" + encodeURIComponent(hw.hole.n) },
        h("span", { class: "sign-strip", text: "Hole of the week" }),
        h("img", { src: safeImg(hw.hole.img), alt: "Hole card for " + hw.c.name + " hole " + hw.hole.n, width: 480, height: 800 }),
        h("span", { class: "sign-body" },
          h("span", { class: "sign-title", text: hw.c.name + " " + hw.hole.n + " · " + String(hw.hole.name || "") }),
          h("span", { class: "muted small", text: "Par " + hw.hole.par + ", " + fmtLen(hw.hole.len_m) }))) : null,
      spot ? h("a", { class: "sign sign-link week-disc", href: "#/discs/" + encodeURIComponent(spot.id) },
        h("img", { src: safeImg(spot.img), alt: "", width: 84, height: 84 }),
        h("span", { class: "sign-body" },
          h("span", { class: "kicker", text: "Disc spotlight" }),
          h("span", { class: "sign-title", text: spot.name }),
          h("span", { class: "muted small", text: String(spot.stability || "") + " " + String(spot.category || "").toLowerCase() + " · " + [spot.speed, spot.glide, spot.turn, spot.fade].map(fmtNum).join(" / ") }))) : null);

    out.push(h("div", { class: "home-top" }, welcome, side));

    out.push(h("section", { class: "rooms-section", "aria-labelledby": "rooms-title" },
      h("h2", { id: "rooms-title", text: "Pick a room" }),
      h("div", { class: "doors" }, ROOM_DOORS.map(function (r) {
        return h("a", { class: "door " + r[3], href: r[0] }, h("span", { class: "door-name", text: r[1] }), h("span", { class: "door-text", text: r[2] }));
      }))));

    // A line of lore from one of the playable courses, a new one each week.
    var lore = [];
    d.courses.forEach(function (c) {
      if (!c.playable || typeof c.story !== "string") return;
      c.story.split(/\n\s*\n/).forEach(function (para) {
        para.split(/(?<=[.!?])\s+/).forEach(function (sent) { if (sent.length > 40 && sent.length < 170) lore.push({ c: c, t: sent }); });
      });
    });
    var lw = weekPick(lore, 1);
    if (lw) {
      out.push(h("section", { class: "lore-band" },
        h("div", {}, h("span", { class: "kicker", text: "Overheard at the scorers' table" }), h("p", { class: "lore-quote", text: "“" + lw.t + "”" })),
        h("a", { class: "btn btn-light", href: "#/courses/" + encodeURIComponent(lw.c.id), text: "Read " + lw.c.name + "'s story" })));
    }

    out.push(h("section", { class: "cta", "aria-labelledby": "cta-title" },
      h("h2", { id: "cta-title", text: "Tell us what you think" }),
      h("p", { text: "You're playtesting, so your opinion shapes the game. Every disc, course and hole here has a Like / Dislike button and a box to say why, and anyone can send a request." }),
      h("div", { class: "fb-actions" },
        h("a", { class: "btn btn-primary", href: "#/discs", text: "Rate the discs" }),
        h("a", { class: "btn", href: "#/courses", text: "Rate the courses and holes" }),
        h("a", { class: "btn", href: "#/ask", text: "Make a request" }))));
    if (d.game_version) out.push(h("p", { class: "muted small", text: "Data from game version " + d.game_version + "." }));
    return out;
  }

  function renderLocals() {
    return [
      pageHead("The Locals", "The regulars you'll meet on the courses. Every local will have a home course, a favorite disc and a story of their own."),
      h("div", { class: "sign locals-soon" },
        h("span", { class: "sign-tag", text: "Coming later" }),
        h("h2", { text: "Pull up a chair" }),
        h("p", { text: "The locals haven't arrived yet. When they do, each one gets a card here: where they play, what's in their bag, the hole they always talk about, and how you've done against them." }),
        h("p", { class: "muted", text: "Keep an ear out at the scorers' table. Some of them like to leave clues." })),
      h("div", { class: "locals-row" }, DATA.courses.filter(function (c) { return c.playable; }).map(function (c) {
        return h("div", { class: "local-card" }, h("span", { class: "local-face", "aria-hidden": "true" }), h("strong", { text: "A local" }), h("span", { class: "muted small", text: "Home course: " + c.name }));
      }))
    ];
  }

  /* --- lost discs (an easter egg) --- */

  var LOST_KEY = "dgp_lost_discs";
  var LOST_SPOTS = ["footer", "looks", "throws", "pond"];
  function lostFound() {
    try { var v = JSON.parse(localStorage.getItem(LOST_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function lostDisc(spot) {
    return h("button", { type: "button", class: "lost-disc lost-" + spot, "data-lost": spot, "aria-label": "Something is lying in the grass" });
  }
  var toastTimer = null;
  function toast(text) {
    var t = document.getElementById("toast");
    if (!t) return;
    t.textContent = text;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 4200);
  }
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("[data-lost]");
    if (!b) return;
    var spot = b.getAttribute("data-lost");
    if (LOST_SPOTS.indexOf(spot) < 0) return;
    var found = lostFound();
    var isNew = found.indexOf(spot) < 0;
    if (isNew) { found = found.filter(function (x) { return LOST_SPOTS.indexOf(x) >= 0; }); found.push(spot); try { localStorage.setItem(LOST_KEY, JSON.stringify(found)); } catch (e) { /* private mode */ } }
    b.classList.add("spin");
    setTimeout(function () { b.classList.remove("spin"); }, 700);
    var n = found.filter(function (x) { return LOST_SPOTS.indexOf(x) >= 0; }).length, all = LOST_SPOTS.length;
    if (n >= all) { setTimeout(openReveal, isNew ? 750 : 0); return; }
    if (!isNew) toast("You already picked this one up. " + n + " of " + all + " lost discs found.");
    else toast("You found a lost disc! " + n + " of " + all + ". The rest are hidden around the clubhouse.");
  });

  /* the reward for all 4: a code for the game's Redeem box (Locker > Account).
     Kept lightly scrambled so it isn't plain text in the source. */
  function clubCode() {
    try { return atob("==wc1NXZKByJul2YzlGR".split("").reverse().join("")); } catch (e) { return ""; }
  }
  function openReveal() {
    var code = clubCode();
    var codeBox = h("span", { class: "reveal-code", text: code });
    // both labels sit in the same spot so the button keeps its size when it says "Copied"
    var copyBtn = h("button", { type: "button", class: "btn reveal-copy", "aria-label": "Copy code" },
      h("span", { class: "copy-label", text: "Copy code" }), h("span", { class: "copied-label", "aria-hidden": "true", text: "Copied" }));
    copyBtn.addEventListener("click", function () {
      function done() {
        copyBtn.classList.add("copied"); copyBtn.setAttribute("aria-label", "Copied");
        setTimeout(function () { copyBtn.classList.remove("copied"); copyBtn.setAttribute("aria-label", "Copy code"); }, 2000);
      }
      function pick() { var r = document.createRange(); r.selectNodeContents(codeBox); var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); try { if (document.execCommand("copy")) done(); } catch (e) { /* the code stays selected to copy by hand */ } }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, pick);
      else pick();
    });
    modal.classList.add("modal-reveal");
    openModal(h("div", { class: "reveal" },
      h("p", { class: "kicker", text: "Lost and found" }),
      h("h2", { id: "modal-title", text: "The clubhouse owes you one" }),
      h("p", { class: "reveal-lead", text: "You found all " + LOST_SPOTS.length + " lost discs. Here's a code for the game:" }),
      h("div", { class: "reveal-code-row" }, codeBox, copyBtn),
      h("p", { class: "reveal-how" }, "In the game, open ", h("strong", { text: "Locker › Account" }), " and type it into ", h("strong", { text: "Redeem a code" }), ". Capitals and apostrophes don't matter."),
      h("div", { class: "reveal-prize" },
        h("span", { class: "gold-seal", "aria-hidden": "true" }, h("span", { text: "Club" }), h("span", { text: "house" })),
        h("div", {},
          h("p", { class: "reveal-disc" }, h("strong", { text: "Jolt" }), " · Benchwarmer Labs"),
          h("p", { class: "reveal-flight", text: "Fairway driver · 8 / 5 / 0 / 2" }),
          h("p", { class: "reveal-note", text: "A Clubhouse exclusive with a gold stamp. It isn't sold in the shop. One per golfer." }))),
      h("p", { class: "reveal-later", text: "Lost the code? Click any lost disc you've found to see this again." })
    ), "The clubhouse owes you one");
  }

  /* --- discs --- */

  function sortedDiscs() {
    var s = discState;
    var q = s.q.trim().toLowerCase();
    var brandOrder = {};
    DATA.brands.forEach(function (b, i) { brandOrder[b.id] = i; });
    var list = DATA.discs.filter(function (d) {
      if (s.brand !== "all" && d.brand !== s.brand) return false;
      if (s.type !== "all" && d.category !== s.type) return false;
      if (s.stab !== "all" && d.stability !== s.stab) return false;
      if (q) {
        var hay = [d.name, d.brand_name, d.category, d.stability, d.unlock].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    function byName(a, b) { return a.name.localeCompare(b.name); }
    function bySpeed(a, b) { return (a.speed - b.speed) || byName(a, b); }
    var cmp = {
      speed: bySpeed,
      price: function (a, b) { return (a.price - b.price) || bySpeed(a, b); },
      name: byName,
      brand: function (a, b) { return ((brandOrder[a.brand] || 0) - (brandOrder[b.brand] || 0)) || bySpeed(a, b); },
      type: function (a, b) { return (CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category)) || bySpeed(a, b); }
    }[s.sort] || bySpeed;
    list.sort(cmp);
    if (s.desc) list.reverse();
    return list;
  }

  function discCard(d) {
    var brand = brandById(d.brand);
    var col = safeColor(d.color);
    return h("a", { class: "disc-card", href: "#/discs/" + encodeURIComponent(d.id), style: col ? { "--disc": col } : null,
      "aria-label": d.name + ", " + d.brand_name + " " + d.category + (d.guest ? ", guest disc" : "") },
      discImg(d.img, d.name + " disc", false),
      d.guest ? h("span", { class: "chip chip-guest guest-tag", text: "Guest" }) : null,
      h("span", { class: "disc-body" },
        h("span", { class: "disc-head" },
          h("span", {},
            h("span", { class: "disc-name", text: d.name }),
            h("span", { class: "disc-brand", style: { display: "block" }, text: d.brand_name })),
          priceNode(d)),
        h("span", { class: "disc-tags" },
          h("span", { class: "chip chip-plain", text: d.category }),
          h("span", { class: stabClass(d.stability), text: d.stability })),
        flightList(d),
        h("span", { class: "disc-unlock", text: d.unlock }),
        brand && brand.trait ? h("span", { class: "disc-trait", text: brand.trait.name + ": " + brand.trait.note }) : null));
  }

  function selectField(label, id, options, value, onChange) {
    var sel = h("select", { id: id },
      options.map(function (o) { return h("option", { value: o[0], text: o[1] }); }));
    sel.value = value;
    sel.addEventListener("change", function () { onChange(sel.value); });
    return h("div", { class: "field" }, h("label", { for: id, text: label }), sel);
  }

  function renderDiscs() {
    var grid = h("div", { class: "grid disc-grid", id: "disc-grid" });
    var count = h("p", { class: "result-count", role: "status", "aria-live": "polite" });
    function refresh() {
      var list = sortedDiscs();
      clear(grid);
      if (!list.length) grid.appendChild(h("p", { class: "empty-note", text: "No discs match. Try another filter." }));
      list.forEach(function (d) { grid.appendChild(discCard(d)); });
      count.textContent = "Showing " + list.length + " of " + plural(DATA.discs.length, "disc", "discs");
    }
    var brandOpts = [["all", "All"]].concat(DATA.brands.map(function (b) { return [b.id, b.name]; }));
    var typeOpts = [["all", "All"]].concat(CATEGORIES.map(function (c) { return [c, c]; }));
    var stabOpts = [["all", "All"]].concat(STABILITIES.map(function (c) { return [c, c]; }));
    var sortOpts = [["speed", "By speed"], ["price", "By price"], ["name", "By name"], ["brand", "By brand"], ["type", "By type"]];

    var search = h("input", { type: "search", id: "f-q", placeholder: "Name, brand, unlock...", autocomplete: "off" });
    search.value = discState.q;
    search.addEventListener("input", function () { discState.q = search.value; refresh(); });

    var dirBtn = h("button", { type: "button", class: "btn dir-btn" });
    function setDir() {
      dirBtn.textContent = discState.desc ? "↓" : "↑";
      dirBtn.setAttribute("aria-label", discState.desc ? "Descending order (click for ascending)" : "Ascending order (click for descending)");
      dirBtn.setAttribute("title", discState.desc ? "Descending" : "Ascending");
    }
    setDir();
    dirBtn.addEventListener("click", function () { discState.desc = !discState.desc; setDir(); refresh(); });

    var sortSel = h("select", { id: "f-sort" }, sortOpts.map(function (o) { return h("option", { value: o[0], text: o[1] }); }));
    sortSel.value = discState.sort;
    sortSel.addEventListener("change", function () { discState.sort = sortSel.value; refresh(); });

    var filters = h("form", { class: "filters", role: "search", "aria-label": "Filter discs", onsubmit: function (e) { e.preventDefault(); } },
      h("div", { class: "field" }, h("label", { for: "f-q", text: "Search" }), search),
      selectField("Brand", "f-brand", brandOpts, discState.brand, function (v) { discState.brand = v; refresh(); }),
      selectField("Type", "f-type", typeOpts, discState.type, function (v) { discState.type = v; refresh(); }),
      selectField("Stability", "f-stab", stabOpts, discState.stab, function (v) { discState.stab = v; refresh(); }),
      h("div", { class: "field" }, h("label", { for: "f-sort", text: "Sort" }), h("div", { class: "sort-row" }, sortSel, dirBtn)));

    var reset = h("button", { type: "button", class: "btn", text: "Clear filters", onclick: function () {
      discState.brand = "all"; discState.type = "all"; discState.stab = "all"; discState.q = "";
      discState.sort = "speed"; discState.desc = false;
      render(true);
    } });

    refresh();
    return [
      pageHead("Discs", "Every mold in the game, with the same filters as the in-game Pro Shop. Tap a disc for the details and to tell us what you think of it."),
      filters,
      h("div", { class: "result-bar" }, count, reset),
      grid
    ];
  }

  function discDetail(d) {
    var brand = brandById(d.brand);
    var col = safeColor(d.color);
    var stages = (DATA.wear && DATA.wear.stages) || [];
    var wornRows = stages.map(function (st) {
      var w = wornFlight(d.turn, d.fade, st.from);
      return h("tr", {},
        h("td", { text: st.name }),
        h("td", { class: "num", text: fmtNum(st.from) + "%" }),
        h("td", { class: "num", text: fmtNum(w.turn) }),
        h("td", { class: "num", text: fmtNum(w.fade) }));
    });
    var sold = d.starter ? "Starter disc (everyone has one)"
      : d.guest ? "Guest disc: only in the Pro Shop on its guest days"
      : d.for_sale ? "Sold in the Pro Shop once unlocked" : "Not sold in the Pro Shop";
    return h("div", { class: "disc-detail", style: col ? { "--disc": col } : null },
      h("h2", { id: "modal-title" }, d.name, " ", d.guest ? h("span", { class: "chip chip-guest", text: "Guest" }) : null),
      h("div", { class: "detail-top" },
        discImg(d.img, d.name + " disc", true),
        h("div", {},
          h("div", { class: "detail-flight" }, flightList(d)),
          h("dl", { class: "detail-facts", style: { "margin-top": "14px" } },
            h("dt", { text: "Brand" }), h("dd", { text: d.brand_name }),
            h("dt", { text: "Type" }), h("dd", { text: d.category }),
            h("dt", { text: "Stability" }), h("dd", {}, h("span", { class: stabClass(d.stability), text: d.stability })),
            h("dt", { text: "Price" }), h("dd", {}, priceNode(d)),
            h("dt", { text: "Unlock" }), h("dd", { text: d.unlock }),
            h("dt", { text: "Shop" }), h("dd", { text: sold }),
            brand && brand.trait ? [h("dt", { text: "Plastic" }), h("dd", { text: brand.trait.name + ": " + brand.trait.note })] : null))),
      brand && brand.about ? h("p", { class: "muted", style: { "margin-top": "14px" } }, h("strong", { text: d.brand_name + ": " }), brand.about) : null,
      h("p", { style: { "margin-top": "12px" } }, h("a", { class: "btn btn-small", href: compareHref([d.id]), text: "Compare with other discs" })),
      stages.length ? h("details", { class: "fb-details" },
        h("summary", { text: "Worn flight numbers" }),
        h("div", { class: "table-scroll" }, h("table", {},
          h("thead", {}, h("tr", {}, h("th", { text: "Stage" }), h("th", { class: "num", text: "From wear" }), h("th", { class: "num", text: "Turn" }), h("th", { class: "num", text: "Fade" }))),
          h("tbody", {}, wornRows))),
        h("p", { class: "small muted" }, "More on the ", h("a", { href: "#/wear", text: "Wear page" }), ".")) : null,
      feedbackWidget({ type: "disc", id: d.id, name: d.name, label: d.name }));
  }

  /* --- compare discs --- */

  var CMP_COLORS = ["#f08a24", "#3fa7e0", "#d45ad0", "#5fc26a"];
  var CMP_MAX = 4;

  // The discs in the address (#/compare/id1,id2), known ones only, at most 4.
  function compareIds(raw) {
    var out = [];
    String(raw || "").split(",").forEach(function (id) {
      if (id && discById(id) && out.indexOf(id) < 0 && out.length < CMP_MAX) out.push(id);
    });
    return out;
  }
  function compareHref(ids) { return "#/compare" + (ids.length ? "/" + ids.map(encodeURIComponent).join(",") : ""); }

  // The overhead chart: each disc's flight line from the tee (bottom) up the
  // fairway, with distance lines every 50 ft.
  function flightChart(discs) {
    var NS = "http://www.w3.org/2000/svg";
    var el = function (tag, attrs) {
      var e = document.createElementNS(NS, tag);
      for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, String(attrs[k]));
      return e;
    };
    var far = 100, wide = 40;
    discs.forEach(function (d) {
      (Array.isArray(d.flight) ? d.flight : []).forEach(function (p) {
        far = Math.max(far, Number(p[1]) || 0);
        wide = Math.max(wide, Math.abs(Number(p[0]) || 0));
      });
    });
    far = Math.ceil((far + 20) / 50) * 50;
    wide = Math.ceil((wide + 15) / 25) * 25;
    var W = 360, H = 520, padT = 14, padB = 26;
    var sy = (H - padT - padB) / far, sx = Math.min(sy, (W / 2 - 10) / wide);
    var X = function (a) { return W / 2 + a * sx; }, Y = function (b) { return H - padB - b * sy; };
    var svg = el("svg", { viewBox: "0 0 " + W + " " + H, class: "cmp-chart", role: "img",
      "aria-label": "Flight lines from above: " + discs.map(function (d) { return d.name; }).join(", ") });
    for (var f = 50; f <= far; f += 50) {
      svg.appendChild(el("line", { x1: 0, x2: W, y1: Y(f), y2: Y(f), class: "cmp-grid" }));
      var t = el("text", { x: 4, y: Y(f) - 3, class: "cmp-tick" }); t.textContent = f + " ft"; svg.appendChild(t);
    }
    svg.appendChild(el("line", { x1: X(0), x2: X(0), y1: Y(0), y2: Y(far), class: "cmp-center" }));
    discs.forEach(function (d, i) {
      var pts = (Array.isArray(d.flight) ? d.flight : []).map(function (p) { return X(Number(p[0]) || 0).toFixed(1) + "," + Y(Number(p[1]) || 0).toFixed(1); });
      if (pts.length < 2) return;
      svg.appendChild(el("polyline", { points: pts.join(" "), class: "cmp-shadow" }));
      svg.appendChild(el("polyline", { points: pts.join(" "), class: "cmp-line", stroke: CMP_COLORS[i] }));
      var last = d.flight[d.flight.length - 1];
      svg.appendChild(el("circle", { cx: X(last[0]), cy: Y(last[1]), r: 5, fill: CMP_COLORS[i], class: "cmp-dot" }));
    });
    var tee = el("text", { x: W / 2, y: H - 8, class: "cmp-tick", "text-anchor": "middle" }); tee.textContent = "Tee"; svg.appendChild(tee);
    return svg;
  }

  function renderCompare(raw) {
    var ids = compareIds(raw);
    var discs = ids.map(discById);
    var sorted = DATA.discs.slice().sort(function (a, b) { return a.speed - b.speed || a.name.localeCompare(b.name); });
    var go = function (list) { location.hash = compareHref(list); };

    var picker = h("select", { id: "cmp-add", "aria-label": "Add a disc", disabled: ids.length >= CMP_MAX, onchange: function (e) {
      var v = e.target.value; if (v) go(ids.concat([v]));
    } }, h("option", { value: "", text: ids.length >= CMP_MAX ? "Four discs at most" : "Add a disc..." }),
      ["Putter", "Approach", "Midrange", "Fairway", "Distance"].map(function (cat) {
        var list = sorted.filter(function (d) { return d.category === cat && ids.indexOf(d.id) < 0; });
        return list.length ? h("optgroup", { label: cat }, list.map(function (d) {
          return h("option", { value: d.id, text: d.name + "  (" + [d.speed, d.glide, d.turn, d.fade].join(" / ") + ")" });
        })) : null;
      }));

    var chips = h("ul", { class: "cmp-chips" }, discs.map(function (d, i) {
      return h("li", { style: { "--c": CMP_COLORS[i] } },
        h("span", { class: "cmp-swatch", "aria-hidden": "true" }),
        h("a", { href: "#/discs/" + encodeURIComponent(d.id), text: d.name }),
        h("button", { type: "button", class: "cmp-x", "aria-label": "Remove " + d.name, text: "×", onclick: function () {
          go(ids.filter(function (x) { return x !== d.id; }));
        } }));
    }));

    var out = [
      pageHead("Compare Discs", "Pick up to four discs to see their flights side by side, from above, with their numbers."),
      h("div", { class: "cmp-bar" }, chips, picker, ids.length ? h("button", { type: "button", class: "btn btn-small", text: "Clear", onclick: function () { go([]); } }) : null)
    ];
    if (!discs.length) {
      out.push(h("p", { class: "muted", text: "Add a disc to start. You can also open any disc on the Discs page and press Compare." }));
      return out;
    }
    var far = function (d) { var f = d.flight || []; return f.length ? Math.round(f[f.length - 1][1]) : 0; };
    var side = function (d) {
      var f = d.flight || []; if (!f.length) return "";
      var x = Math.round(f[f.length - 1][0]);
      return x === 0 ? "straight" : Math.abs(x) + " ft " + (x > 0 ? "right" : "left");
    };
    var row = function (label, fn) {
      return h("tr", {}, h("th", { scope: "row", text: label }), discs.map(function (d, i) {
        var v = fn(d, i);
        return h("td", {}, v);
      }));
    };
    out.push(h("div", { class: "cmp-layout" },
      h("figure", { class: "panel cmp-figure" }, flightChart(discs),
        h("figcaption", { class: "small muted", text: "A right-handed backhand thrown at each disc's own sweet spot (the white notch on the power bar), flat, with no wind, to where it lands. Skips and rolls not shown. A left-handed or forehand throw mirrors it." })),
      h("div", { class: "table-scroll cmp-table-wrap" }, h("table", { class: "cmp-table" },
        h("thead", {}, h("tr", {}, h("th", { text: "" }), discs.map(function (d, i) {
          return h("th", { scope: "col", style: { "--c": CMP_COLORS[i] } }, h("span", { class: "cmp-swatch", "aria-hidden": "true" }), d.name);
        }))),
        h("tbody", {},
          row("Type", function (d) { return d.category; }),
          row("Brand", function (d) { return d.brand_name; }),
          row("Speed", function (d) { return fmtNum(d.speed); }),
          row("Glide", function (d) { return fmtNum(d.glide); }),
          row("Turn", function (d) { return fmtNum(d.turn); }),
          row("Fade", function (d) { return fmtNum(d.fade); }),
          row("Stability", function (d) { return h("span", { class: stabClass(d.stability), text: d.stability }); }),
          row("Carry", function (d) { return far(d) + " ft"; }),
          row("Lands", function (d) { return side(d); }),
          row("Price", function (d) { return priceNode(d); }),
          row("Unlock", function (d) { return d.unlock; }))))));
    return out;
  }

  /* --- looks --- */

  function tierBadge(key) {
    var t = tierByKey(key);
    var col = t && safeColor(t.color);
    return h("span", { class: "badge tier-badge", style: col ? { background: col } : null, text: t ? t.name : key });
  }

  function renderLooks() {
    var L = DATA.looks || {};
    var out = [pageHead("Looks", "Every disc can come in different looks: colors, finishes, patterns, foils and special stamps.")];
    if (L.same_flight) out.push(h("p", { class: "callout", text: L.same_flight }));

    out.push(h("h2", { text: "Rarity tiers" }));
    out.push(h("div", { class: "grid tier-ladder" }, (L.tiers || []).map(function (t) {
      var col = safeColor(t.color);
      var rule = (L.tier_rules || []).filter(function (r) { return r[0] === t.key; })[0];
      return h("div", { class: "panel tier-card", style: col ? { "--tier": col } : null },
        h("h3", {}, tierBadge(t.key)),
        rule ? h("p", { text: rule[1] }) : null,
        h("p", { class: "premium", text: "Premium: +" + Number(t.premium).toLocaleString("en-US") + " " + currency() }));
    })));
    if ((L.tier_rules || []).length) {
      out.push(h("p", { class: "muted small", text: "A look takes the highest tier whose rule it meets, checked from the top:" }));
      out.push(h("ol", { class: "rules-list small" }, L.tier_rules.map(function (r) {
        return h("li", {}, tierBadge(r[0]), " ", r[1]);
      })));
    }

    if ((L.how || []).length) {
      out.push(h("h2", { text: "How rarity works" }));
      out.push(h("div", { class: "grid how-grid" }, L.how.map(function (x) {
        return h("div", { class: "panel how-card" }, h("h3", { text: x[0] }), h("p", { text: x[1] }));
      })));
    }

    out.push(h("h2", { text: "The parts of a look" }));
    var finishTable = h("table", {},
      h("thead", {}, h("tr", {}, h("th", { text: "Finish" }), h("th", { text: "Plastic grade" }))),
      h("tbody", {}, (L.finishes || []).map(function (f) {
        return h("tr", {}, h("td", { text: f.name }), h("td", { text: f.grade }));
      })));
    function chips(list) { return h("ul", { class: "chip-list" }, (list || []).map(function (x) { return h("li", { text: x }); })); }
    out.push(h("div", { class: "grid parts-grid" },
      h("div", { class: "panel" }, h("h3", { text: "Finishes" }), finishTable,
        h("p", { class: "small muted", style: { "margin-top": "8px" } }, "The plastic grade sets how fast a disc wears. See ", h("a", { href: "#/wear", text: "Wear" }), ".")),
      h("div", { class: "panel" },
        h("h3", { text: "Patterns" }), chips(L.patterns),
        h("h3", { style: { "margin-top": "14px" }, text: "Foils" }), chips(L.foils),
        h("h3", { style: { "margin-top": "14px" }, text: "Editions" }), chips(L.editions))));
    out.push(h("div", { class: "panel", style: { "margin-top": "16px" } },
      h("h3", { text: "Colors" }),
      h("ul", { class: "swatches" }, (L.colors || []).map(function (c) {
        var col = safeColor(c.hex);
        return h("li", {}, h("span", { class: "swatch", style: col ? { "--sw": col } : null, "aria-hidden": "true" }), h("span", { text: c.name }));
      }).concat([h("li", {}, h("button", { type: "button", class: "swatch lost-swatch", "data-lost": "looks", "aria-label": "Finders Keepers" }), h("span", { text: "Finders Keepers" }))]))));

    out.push(h("h2", { text: "Example looks" }));
    function lookCard(e) {
      var t = tierByKey(e.tier);
      var col = t && safeColor(t.color);
      return h("figure", { class: "panel look-card", style: { margin: "0", "--tier": col || "var(--line)" } },
        discImg(e.img, e.disc_name + " in the " + e.name + " look", false),
        h("figcaption", { class: "look-body" },
          h("h3", { text: e.name }),
          h("span", { class: "muted small", text: e.disc_name }),
          h("span", { class: "disc-tags" }, tierBadge(e.tier), h("span", { class: "chip chip-plain", text: e.grade }))));
    }
    var examples = L.examples || [];
    var shown = {};
    (L.tiers || []).forEach(function (t) {
      var mine = examples.filter(function (e) { return e.tier === t.key; });
      if (!mine.length) return;
      shown[t.key] = true;
      var rule = (L.tier_rules || []).filter(function (r) { return r[0] === t.key; })[0];
      out.push(h("h3", { class: "tier-head" }, tierBadge(t.key), rule ? h("span", { class: "muted small", text: " " + rule[1] }) : null));
      out.push(h("div", { class: "grid look-grid" }, mine.map(lookCard)));
    });
    var rest = examples.filter(function (e) { return !shown[e.tier]; });
    if (rest.length) out.push(h("div", { class: "grid look-grid" }, rest.map(lookCard)));
    return out;
  }

  /* --- wear --- */

  function wornFlight(turn, fade, pct) {
    var W = DATA.wear || {};
    var stages = W.stages || [];
    var lim = W.limits || {};
    var turnMin = typeof lim.turn_min === "number" ? lim.turn_min : -5;
    var fadeMin = typeof lim.fade_min === "number" ? lim.fade_min : 0;
    var sumMin = typeof lim.turn_plus_fade_min === "number" ? lim.turn_plus_fade_min : -3;
    var stage = stages[0] || { name: "", turn: 0, fade: 0, from: 0 };
    for (var i = 0; i < stages.length; i++) if (stages[i].from <= pct) stage = stages[i];
    if (stage.turn === 0 && stage.fade === 0) return { turn: turn, fade: fade, stage: stage };
    var f = Math.max(fade + stage.fade, fadeMin);
    var t = Math.max(turn + stage.turn, turnMin);
    if (t + f < sumMin) t = sumMin - f;
    t = Math.min(t, turn);
    f = Math.min(f, fade);
    return { turn: t, fade: f, stage: stage };
  }

  function wearCalc() {
    var discs = DATA.discs.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    var sel = h("select", { id: "wc-disc" }, discs.map(function (d) {
      return h("option", { value: d.id, text: d.name + " (" + [d.speed, d.glide, d.turn, d.fade].map(fmtNum).join(" / ") + ")" });
    }));
    var start = discs.filter(function (d) { return d.id === "danger_noodle"; })[0] || discs[0];
    if (start) sel.value = start.id;
    var range = h("input", { type: "range", id: "wc-pct", min: 0, max: 100, step: 1, value: 60, "aria-label": "Wear percent (slider)" });
    var num = h("input", { type: "number", id: "wc-pct-n", min: 0, max: 100, step: 1, value: 60 });
    var stageOut = h("p", { class: "calc-stage", "aria-live": "polite" });
    var printedBox = h("div");
    var wornBox = h("div");
    var note = h("p", { class: "small muted" });

    function update(src) {
      var pct = parseFloat(src === "num" ? num.value : range.value);
      if (isNaN(pct)) pct = 0;
      pct = Math.max(0, Math.min(100, pct));
      if (src === "num") range.value = String(pct); else num.value = String(pct);
      var d = discById(sel.value);
      if (!d) return;
      var w = wornFlight(d.turn, d.fade, pct);
      stageOut.textContent = (w.stage.name || "") + " at " + fmtNum(pct) + "% wear";
      clear(printedBox); printedBox.appendChild(flightList(d));
      var worn = { speed: d.speed, glide: d.glide, turn: w.turn, fade: w.fade };
      clear(wornBox); wornBox.appendChild(flightList(worn, { turn: w.turn !== d.turn, fade: w.fade !== d.fade }));
      note.textContent = (w.turn === d.turn && w.fade === d.fade)
        ? "No change at this stage: it flies like the numbers printed on it."
        : "Turn " + fmtNum(d.turn) + " → " + fmtNum(w.turn) + ", fade " + fmtNum(d.fade) + " → " + fmtNum(w.fade) + ". Speed and glide never change.";
    }
    sel.addEventListener("change", function () { update("range"); });
    range.addEventListener("input", function () { update("range"); });
    num.addEventListener("input", function () { update("num"); });
    update("range");

    return h("div", { class: "panel calc" },
      h("div", { class: "calc-controls" },
        h("h3", { text: "Worn numbers calculator" }),
        h("div", { class: "field" }, h("label", { for: "wc-disc", text: "Disc" }), sel),
        h("div", { class: "field" }, h("label", { for: "wc-pct-n", text: "Wear %" }), h("div", { class: "range-row" }, range, num))),
      h("div", { class: "calc-out" },
        stageOut,
        h("div", { class: "calc-compare" },
          h("span", { class: "lbl", text: "Printed" }), printedBox,
          h("span", { class: "lbl", text: "Worn" }), wornBox),
        note));
  }

  function renderWear() {
    var W = DATA.wear || {};
    var out = [pageHead("Wear", "Discs wear as you play real rounds. Worn discs turn more and fade less.")];
    if ((W.rules || []).length) {
      out.push(h("div", { class: "panel" }, h("h2", { style: { "margin-top": "0" }, text: "How wear works" }),
        h("ul", { class: "rules-list" }, W.rules.map(function (r) { return h("li", { text: r }); }))));
    }

    out.push(h("h2", { text: "Try it" }));
    out.push(wearCalc());

    out.push(h("h2", { text: "Wear stages" }));
    out.push(h("div", { class: "panel table-scroll" }, h("table", { class: "wear-table" },
      h("thead", {}, h("tr", {}, h("th", { text: "Stage" }), h("th", { class: "num", text: "From" }), h("th", { class: "num", text: "Turn change" }), h("th", { class: "num", text: "Fade change" }))),
      h("tbody", {}, (W.stages || []).map(function (s) {
        return h("tr", {}, h("td", { text: s.name }), h("td", { class: "num", text: fmtNum(s.from) + "%" }), h("td", { class: "num", text: fmtSigned(s.turn) }), h("td", { class: "num", text: fmtSigned(s.fade) }));
      })))));
    if (W.limits) {
      out.push(h("p", { class: "small muted", text: "Limits: fade never below " + fmtNum(W.limits.fade_min) + ", turn never below " + fmtNum(W.limits.turn_min) + ", turn + fade never below " + fmtNum(W.limits.turn_plus_fade_min) + ". A worn disc never gets less understable than it started." }));
    }
    if ((W.warn_at || []).length) {
      out.push(h("p", { class: "small muted", text: "Wear warnings at: " + W.warn_at.map(function (x) { return fmtNum(x) + "%"; }).join(" and ") + "." }));
    }

    out.push(h("h2", { text: "Plastic grades" }));
    out.push(h("div", { class: "panel table-scroll" }, h("table", { class: "wear-table" },
      h("thead", {}, h("tr", {}, h("th", { text: "Grade" }), h("th", { text: "Finishes" }), h("th", { class: "num", text: "Crack chance at 100%" }))),
      h("tbody", {}, (W.grades || []).map(function (g) {
        return h("tr", {}, h("td", { text: g.name }), h("td", { text: (g.finishes || []).join(", ") }), h("td", { class: "num", text: fmtNum(Math.round(g.crack_chance * 1000) / 10) + "%" }));
      })))));
    out.push(h("p", { class: "small muted", text: "Crack chance is per hard hit once a disc is at 100% wear." }));

    var gradeNames = (W.grades || []).map(function (g) { return g.name; });
    out.push(h("h2", { text: "Wear per event" }));
    out.push(h("div", { class: "panel table-scroll" }, h("table", { class: "wear-table" },
      h("thead", {}, h("tr", {}, h("th", { text: "Event" }),
        [0, 1, 2].map(function (i) { return h("th", { class: "num", text: gradeNames[i] || ["Base", "Mid-grade", "Premium"][i] }); }))),
      h("tbody", {}, (W.events || []).map(function (e) {
        return h("tr", {}, h("td", { text: e.name }), (e.pct || []).map(function (p) { return h("td", { class: "num", text: fmtNum(p) + "%" }); }));
      })))));
    out.push(h("p", { class: "small muted", text: "Percentage points of wear added each time." }));

    out.push(h("h2", { text: "Found discs" }));
    out.push(h("div", { class: "panel" },
      h("p", { text: "Found discs wear " + fmtNum(W.found_rate) + "× as fast as base plastic, and crack for certain when they reach 100%." }),
      (W.found_words || []).length ? h("div", {}, "Found discs are described as: ", h("ul", { class: "chip-list", style: { "margin-top": "6px" } }, W.found_words.map(function (w) { return h("li", { text: w }); }))) : null));
    return out;
  }

  /* --- courses --- */

  function layoutList(c) {
    return h("ul", { class: "layouts" }, c.layouts.map(function (l) {
      return h("li", {},
        h("span", { class: "lname", text: l.name }),
        h("span", { class: "lmeta", text: plural(l.holes.length, "hole", "holes") + ", par " + l.par }),
        l.rewards && l.rewards.length ? h("span", { style: { display: "block" } }, "Finishing it unlocks: ", rewardNodes(l.rewards)) : null);
    }));
  }

  // The official layouts (each hole set from each tee to each basket), like
  // the game's layout cards: the patch layout first, a strip of the tee
  // colour, holes, par, length, and which tees and baskets.
  // As the game's start.gd: the whole name ("Sprout"), else the name it
  // starts with ("Pond Loop B" -> Pond Loop), else its first tee color word.
  var TEE_STRIPS = { Gold: "#f2bf33", Black: "#29292b", White: "#f2f2ee", Blue: "#4d8cf2", Red: "#e64d40", Green: "#33ad52",
    Sprout: "#8cd966", "Full Grown": "#38853d", "Pond Loop": "#2ea3ad", "The Rows": "#a8422e" };
  function stripColor(name) {
    name = String(name);
    if (TEE_STRIPS[name]) return TEE_STRIPS[name];
    var starts = "";
    Object.keys(TEE_STRIPS).forEach(function (k) {
      if (name.indexOf(k + " ") === 0 && k.length > starts.length) starts = k;
    });
    if (starts) return TEE_STRIPS[starts];
    var words = name.split(" ");
    for (var i = 0; i < words.length; i++) if (TEE_STRIPS[words[i]]) return TEE_STRIPS[words[i]];
    return "#8c9994";
  }
  function officialList(c, compact) {
    var list = c.official || [];
    if (!list.length) return null;
    var items = list.map(function (o) {
      var colour = stripColor(o.name);
      var meta = plural(o.holes, "hole", "holes") + " · par " + o.par + " · " + Math.round(o.len_m * FT_PER_M).toLocaleString("en-US") + " ft";
      return h("li", { class: "olayout" + (o.patch ? " patch" : "") },
        h("span", { class: "strip", style: { background: colour } }),
        h("span", { class: "obody" },
          h("span", { class: "oname" }, o.name, o.patch ? h("span", { class: "badge patch-badge", text: "Patch" }) : null),
          h("span", { class: "ometa", text: meta + (compact ? "" : " · " + o.tee + " tees, " + o.basket + " baskets") })));
    });
    var out = [h("ul", { class: "olayouts" + (compact ? " compact" : "") }, items)];
    if (c.patch_soon) out.push(h("p", { class: "small muted", text: "Patch layout: " + c.patch_layout + ", with the long tees (coming soon)." }));
    else if (!compact && Array.isArray(c.patch_tiers) && c.patch_tiers.length) {
      out.push(h("p", { class: "small muted", text: "The course patch, in one round of " + c.patch_layout + ":" }),
        h("ul", { class: "patch-tiers" }, c.patch_tiers.map(function (t) {
          return h("li", {}, h("strong", { text: String(t.tier || "") + ": " }), String(t.how || ""));
        })));
    } else if (!compact) out.push(h("p", { class: "small muted", text: "Rounds on the patch layout earn the course's patch." }));
    return h("div", {}, out);
  }

  function renderCourses() {
    return [
      pageHead("Courses", "Every course and its layouts. Open a playable course to see each hole's map and rate the holes."),
      h("div", { class: "grid course-grid" }, DATA.courses.map(function (c) {
        var soon = c.coming_soon || !c.playable;
        return h("article", { class: "panel course-card" + (soon ? " soon" : "") },
          h("div", { class: "course-badges" },
            h("span", { class: "badge level-badge", text: c.level }),
            soon ? h("span", { class: "badge chip-soon", text: "Coming soon" }) : null),
          h("h2", { text: c.name }),
          h("p", { class: "muted", style: { margin: "0" }, text: c.about }),
          unlockLine(c),
          soon ? layoutList(c) : officialList(c, true),
          !soon && c.holes.length ? h("a", { class: "btn btn-primary", href: "#/courses/" + encodeURIComponent(c.id), text: "See the " + c.holes.length + " holes" }) : null);
      }))
    ];
  }

  // How a playable course opens (the game's course locks): "To unlock: E or
  // better on Hazel Hollow Sprout", or "Open from the start" for the first.
  // Coming-soon courses say nothing.
  function unlockLine(c, cls) {
    if (c.coming_soon || !c.playable) return null;
    var how = String(c.unlock || "");
    return h("p", { class: "course-unlock" + (cls ? " " + cls : "") },
      how ? [h("b", { text: "To unlock: " }), how] : "Open from the start");
  }

  function holeName(c, hole) { return c.name + " - Hole " + hole.n + " " + hole.name; }

  function showMap(c, hole) {
    var src = safeImg(hole.img);
    openModal(h("div", { class: "modal-map" },
      h("h2", { id: "modal-title", text: "Hole " + hole.n + ": " + hole.name }),
      h("p", { class: "muted", text: c.name + " - par " + hole.par + ", " + fmtLen(hole.len_m) }),
      src ? h("img", { src: src, alt: "Map of " + holeName(c, hole), width: 480, height: 800 }) : null), "Hole map");
  }

  function renderCourse(id) {
    var c = courseById(id);
    if (!c) return renderNotFound();
    var soon = c.coming_soon || !c.playable;
    var out = [
      h("h1", { tabindex: "-1", text: c.name }),
      h("div", { class: "course-badges", style: { "margin-bottom": "10px" } },
        h("span", { class: "badge level-badge", text: c.level }),
        soon ? h("span", { class: "badge chip-soon", text: "Coming soon" }) : null),
      h("p", { class: "lead", text: c.about }),
      unlockLine(c, "lead-unlock"),
      // The course's story: made up for the game (each course its own place
      // with its own owner), a paragraph per blank line.
      c.story ? h("h2", { text: "The story" }) : null,
      c.story ? h("div", { class: "story" }, String(c.story).split(/\n\s*\n/).map(function (para) { return h("p", { text: para }); })) : null,
      h("h2", { text: "Layouts" }),
      (c.official || []).length ? officialList(c, false) : layoutList(c),
      (c.official || []).length ? h("h3", { text: "Hole sets" }) : null,
      (c.official || []).length ? layoutList(c) : null
    ];
    if (soon || !c.holes.length) {
      out.push(h("p", { class: "callout callout-accent", style: { "margin-top": "16px" }, text: "This course is coming soon. Its holes will show up here once it's playable." }));
      return out;
    }
    out.push(feedbackWidget({ type: "course", id: c.id, name: c.name, label: c.name }));
    out.push(h("h2", { text: "Holes" }));
    out.push(h("div", { class: "hole-list" }, c.holes.map(function (hole) {
      var src = safeImg(hole.img);
      var facts = [
        h("span", { class: "fact" }, h("b", { text: "Par" }), String(hole.par)),
        h("span", { class: "fact" }, h("b", { text: "Length" }), fmtLen(hole.len_m))
      ];
      if (hole.has_b) {
        facts.push(h("span", { class: "fact" }, h("b", { text: "B basket" }),
          "par " + (hole.par_b !== undefined ? hole.par_b : "?") + (typeof hole.len_b_m === "number" ? ", " + fmtLen(hole.len_b_m) : "")));
      }
      if (hole.long && typeof hole.len_long_m === "number") {
        facts.push(h("span", { class: "fact" }, h("b", { text: "Long tee" }), fmtLen(hole.len_long_m)));
      } else if (c.long_tees_soon) {
        facts.push(h("span", { class: "fact muted", text: "Long tees coming soon" }));
      }
      var nm = holeName(c, hole);
      var pond = c.id === "firfield" && hole.n === 1 && src;
      return h("article", { class: "panel hole", id: "hole-" + hole.n },
        pond ? h("div", { class: "map-frame" }, h("button", { type: "button", class: "map-btn", "aria-label": "Enlarge the map of hole " + hole.n + ", " + hole.name, onclick: function () { showMap(c, hole); } },
          h("img", { src: src, alt: "Map of hole " + hole.n + ", " + hole.name, width: 480, height: 800, loading: "lazy", decoding: "async" })),
          h("button", { type: "button", class: "pond-disc", "data-lost": "pond", "aria-label": "Something is floating in the pond" })) :
        src ? h("button", { type: "button", class: "map-btn", "aria-label": "Enlarge the map of hole " + hole.n + ", " + hole.name, onclick: function () { showMap(c, hole); } },
          h("img", { src: src, alt: "Map of hole " + hole.n + ", " + hole.name, width: 480, height: 800, loading: "lazy", decoding: "async" })) : h("div"),
        h("div", {},
          h("h3", {}, h("span", { class: "hole-num", text: "Hole " + hole.n + " " }), hole.name),
          h("div", { class: "hole-facts" }, facts),
          h("details", { class: "fb-details" },
            h("summary", { text: "Rate this hole" }),
            feedbackWidget({ type: "hole", id: c.id + ":" + hole.n, name: nm, label: "hole " + hole.n + ", " + hole.name }))));
    })));
    return out;
  }

  /* --- known issues --- */

  // Bugs we know about and haven't fixed yet (data/issues.json, kept by hand).
  function renderIssues() {
    var box = h("div", { class: "issues" }, h("p", { class: "muted", text: "Loading..." }));
    fetch("data/issues.json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) {
        clear(box);
        var list = j && Array.isArray(j.issues) ? j.issues.filter(function (x) { return x && typeof x === "object"; }) : [];
        if (!list.length) append(box, h("p", { text: "No known issues right now." }));
        list.forEach(function (x) {
          append(box, h("section", { class: "panel issue" },
            h("div", { class: "req-head" },
              x.ref ? h("span", { class: "req-num", text: String(x.ref) }) : null,
              h("h2", { text: String(x.title || "") }),
              x.area ? h("span", { class: "chip chip-plain", text: String(x.area) }) : null,
              x.fixed_next ? h("span", { class: "chip chip-fixed", text: "Fixed for the next build" }) : null),
            x.about ? h("p", { text: String(x.about) }) : null,
            x.workaround ? h("p", {}, h("strong", { text: "For now: " }), String(x.workaround)) : null));
        });
        if (typeof j.updated === "string") append(box, h("p", { class: "muted small", text: "Updated " + j.updated + "." }));
      })
      .catch(function () { clear(box); append(box, h("p", { class: "muted", text: "The list couldn't be loaded right now." })); });
    return [
      pageHead("Known Issues", "Bugs we know about and haven't fixed yet, so you don't need to report them again."),
      box,
      h("section", { class: "panel issue-report" },
        h("h2", { text: "Found a bug?" }),
        h("p", {}, "Press F1 in the game, or send it from the ", h("a", { href: "#/ask", text: "Send a Request page" }),
          " with the type Other. Say what you were doing, what happened and what you expected, and which hole or menu it was on. The game version is sent with it."),
        h("p", {}, "Fixed bugs are listed under Fixed on the ", h("a", { href: "#/whatsnew", text: "What's New page" }), "."))
    ];
  }

  /* --- progression --- */

  // Runs of equal numbers in `list` (level 1 first): [{from, to, v}].
  function runs(list) {
    var out = [];
    list.forEach(function (v, i) {
      var last = out[out.length - 1];
      if (last && last.v === v) last.to = i + 1; else out.push({ from: i + 1, to: i + 1, v: v });
    });
    return out;
  }
  // What each skill level costs, in words.
  function costWords(costs) {
    return runs(costs).map(function (r) {
      return (r.from === r.to ? "level " + r.from : "levels " + r.from + " to " + r.to) + " cost" + (r.from === r.to ? "s " : " ") + r.v + (r.from === r.to ? "" : " each");
    }).join(", ");
  }
  // The skill points the golfer's levels give, in words (`total`: the points
  // in all at each level, level 1 first).
  function pointsWords(total) {
    if (!Array.isArray(total) || total.length < 3) return "";
    var gain = total.slice(1).map(function (v, i) { return v - total[i]; });
    var top = total.length, first = runs(gain)[0];
    return "Each level up to " + (first.to + 1) + " gives " + plural(first.v, "more", "more") + ", and later levels give up to " + Math.max.apply(null, gain) + ", for " + total[top - 1] + " in all at Level " + top + ".";
  }

  // What a round pays, XP and levels, skills, bags and accessories: the
  // numbers come from the game (guide.json "progression").
  function renderProgression() {
    var P = DATA.progression && typeof DATA.progression === "object" ? DATA.progression : {};
    var M = P.money || {}, X = P.xp || {}, S = P.skills || {};
    var cur = typeof P.currency === "string" ? P.currency : currency();
    var n = function (v) { return (Number(v) || 0).toLocaleString("en-US"); };
    var bb = function (v) { return n(v) + " " + cur; };
    var row = function (a, b) { return h("tr", {}, h("th", { scope: "row", text: a }), h("td", { text: b })); };
    var table = function (rows, head) {
      return h("table", { class: "keys-table prog-table" },
        head ? h("thead", {}, h("tr", {}, head.map(function (t) { return h("th", { scope: "col", text: t }); }))) : null,
        h("tbody", {}, rows));
    };
    var courseName = function (id) { var c = courseById(id); return c ? c.name : id; };
    var lm = M.level_mult || {}, cpu = M.cpu_beaten || {};
    var LV = ["Beginner", "Amateur", "Veteran", "Pro"];
    var cpuPay = Object.keys(cpu).reduce(function (m, k) { return Math.max(m, Number(cpu[k]) || 0); }, 0);
    var levels = Array.isArray(X.levels) ? X.levels : [];
    var at = function (lv) { for (var i = 0; i < levels.length; i++) if (levels[i].level === lv) return levels[i]; return null; };
    var gl = Array.isArray(P.gear_levels) ? P.gear_levels : [];
    var top = X.max_level || 42;

    var sections = [
      ["money", cur, [
        h("p", { text: cur + " are the game's money: discs, looks, bags, accessories and cosmetics all cost them. A finished round pays at the end. Practice, the hole editor and a round you quit pay nothing." }),
        h("h3", { text: "Each hole" }),
        table([row("Every hole finished", bb(M.per_hole)), row("Par", "+" + bb(M.par)), row("Birdie", "+" + bb(M.birdie)),
          row("Eagle or better", "+" + bb(M.eagle)), row("Ace", "+" + bb(M.ace) + " (instead of the birdie or eagle bonus)"),
          row("Finishing the round", bb(M.finish_per_hole) + " per hole in it")]),
        h("p", { text: "All of that is multiplied by the course's level:" }),
        table(LV.filter(function (k) { return lm[k] != null; }).map(function (k) {
          var cs = (DATA.courses || []).filter(function (c) { return c.playable && c.level === k; }).map(function (c) { return c.name; });
          return row(k, "x" + lm[k] + (cs.length ? " (" + cs.join(", ") + ")" : ""));
        })),
        h("h3", { text: "On top" }),
        h("ul", {},
          h("li", { text: "Beating a CPU golfer (a lower total): " + bb(cpuPay) + " each for " + (M.cpu_full_holes || 18) + " holes, half of that for 9. Rounds under " + (M.cpu_min_holes || 9) + " holes pay nothing for it. A tie pays half." }),
          h("li", { text: "Winning an online round (a lower total than everyone else): " + bb(M.online_win) + " for each golfer you beat, scaled the same way. Tie for first and each golfer you tied with pays half." }),
          Array.isArray(M.first_finish) && M.first_finish.length ? h("li", { text: "The first time you finish each layout, a one-time bonus. The full courses pay " +
            M.first_finish.map(function (f) { return courseName(f.course) + " " + n(f.bb); }).join(", ") + "." }) : null,
          h("li", { text: "Finishing the tutorial (not skipping it): " + bb(M.lesson) + ", once." }),
          h("li", { text: "A course of your own (or an official hole you edited) pays a flat " + bb(M.custom_per_hole) + " per hole, for up to " + (M.custom_max_holes || 18) + " holes, and nothing else." }))]],
      ["xp", "XP and levels", [
        h("p", { text: "XP comes from the same finished rounds that pay " + cur + ", on the game's own courses only. Each new level gives you skill points. Your level goes online with your golfer, and shows next to your scores on the leaderboards." }),
        table([row("Every hole played", n(X.per_hole) + " XP"), row("Bogey", "+" + n(X.bogey) + " XP"), row("Par", "+" + n(X.par) + " XP"),
          row("Birdie", "+" + n(X.birdie) + " XP"), row("Eagle or better", "+" + n(X.eagle) + " XP"),
          row("Ace", "+" + n(X.ace) + " XP (instead of the birdie or eagle bonus)"),
          row("Finishing the round with no hole picked up", n(X.finish_per_hole) + " XP per hole in it")]),
        h("p", { text: "A double bogey or worse gives only the hole's own XP. Levels go up to " + top + ": the first few come quickly, then each takes 150 XP more than the one before." }),
        at(10) && at(32) && at(top) ? h("p", { class: "muted", text: "For a sense of pace: Level 10 takes " + n(at(10).total) + " XP in all, Level 32 takes " + n(at(32).total) + ", and Level " + top + " takes " + n(at(top).total) + "." }) : null,
        h("details", { class: "prog-levels" }, h("summary", { text: "XP for every level" }),
          table(levels.map(function (l) { return h("tr", {}, h("td", { text: "Level " + l.level }), h("td", { text: n(l.need) + " XP" }), h("td", { text: n(l.total) + " XP" })); }),
            ["Level", "From the level before", "In all"]))]],
      ["skills", "Skills", [
        h("p", {}, "Your golfer starts with " + (S.start || 9) + " skill points. " + pointsWords(S.level_points) + " Spend them on Power, Control, Accuracy and Line Reading (what each does is on the ",
          h("a", { href: "#/howto", text: "How to Play page" }), ")."),
        h("ul", {},
          h("li", { text: "No skill goes past " + (S.all_first || 10) + " until all four have " + (S.all_first || 10) + ". After that, one skill can go up to " + (S.max || 22) + "." }),
          Array.isArray(S.costs) && S.costs.length ? h("li", { text: "Higher skill levels cost more points: " + costWords(S.costs) + "." }) : null,
          S.arm_mph ? h("li", { text: "Power sets how fast you throw: about " + Math.round(S.arm_mph["0"]) + " mph at Power 0 and " + Math.round(S.arm_mph[String(S.max)]) + " mph at Power " + S.max + ", with a level 5 throw. A level 3 Energy bar takes that to " + Math.round(S.arm_mph[String(S.peak)]) + " mph." }) : null,
          h("li", { text: "Moving points between skills is free, any time, in the Locker." }),
          h("li", { text: "A skill accessory adds up to 3 more, so a skill can play at up to " + (S.peak || 25) + "." }),
          h("li", { text: "Every throw and putt has a level, 1 to 5. Below level 5 it uses only part of your Power, Control and Accuracy." }))]],
      ["bags", "Bags", [
        h("p", { text: "A bigger bag carries more discs and has more pockets for accessories. Bags are kept for good." }),
        table((P.bags || []).map(function (b) {
          return h("tr", {}, h("th", { scope: "row", text: String(b.name || "") }), h("td", { text: b.discs + " discs" }),
            h("td", { text: plural(b.pockets, "pocket", "pockets") }), h("td", { class: "nowrap", text: b.price ? bb(b.price) : "Free" }), h("td", { text: String(b.unlock || "").replace(/ to unlock$/, "") }));
        }), ["Bag", "Discs", "Accessories", "Price", "How it opens"])]],
      ["gear", "Accessories", [
        h("p", { text: "Accessories go in your bag's pockets and are kept for good once bought." +
          (gl.length > 2 ? " Every accessory levels up from 1 to 3 as you wear it: it gets the XP of each round it's in your bag, reaching level 2 at " + n(gl[1]) + " XP and level 3 at " + n(gl[2]) + " XP in all." : "") }),
        table((P.accessories || []).map(function (a) {
          return h("tr", {}, h("th", { scope: "row", text: String(a.name || "") }), h("td", {}, String(a.about || ""),
              Array.isArray(a.levels) ? h("span", { class: "small muted", style: { display: "block" }, text: "Level 2: " + a.levels[0] + ". Level 3: " + a.levels[1] + "." }) : null),
            h("td", { class: "nowrap", text: a.price ? bb(a.price) : "" }), h("td", { text: String(a.unlock || "").replace(/ to unlock$/, "") }));
        }), ["Accessory", "What it does", "Price", "How it opens"])]]
    ];
    return [
      pageHead("Progression", "How you earn " + cur + " and XP, what levels and skill points do, and the bags and accessories to spend on."),
      h("nav", { class: "panel toc", "aria-label": "On this page" },
        h("ul", {}, sections.map(function (s) {
          return h("li", {}, h("a", { href: "#/progression", text: s[1], onclick: function (e) {
            e.preventDefault();
            var el = document.getElementById("pg-" + s[0]);
            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
          } }));
        }))),
      sections.map(function (s) { return h("section", { class: "panel howto", id: "pg-" + s[0] }, h("h2", { text: s[1] }), s[2]); })
    ];
  }

  /* --- dye studio --- */

  // The Dye Studio: blanks, colors, the four mini-games, results, patterns,
  // stencil styles and dye levels. The numbers come from the game (guide.json
  // "dye"); the words around them are written here. The pictures (img/dye/)
  // are taken in the game by tests/regress/dye_guide_shots.gd.
  function renderDye() {
    var D = DATA.dye && typeof DATA.dye === "object" ? DATA.dye : {};
    var cur = currency();
    var n = function (v) { return (Number(v) || 0).toLocaleString("en-US"); };
    var bb = function (v) { return n(v) + " " + cur; };
    var row = function (cells, head) {
      return h("tr", {}, cells.map(function (c, i) { return i === 0 && head ? h("th", { scope: "row", text: String(c) }) : h("td", { text: String(c) }); }));
    };
    var table = function (rows, head) {
      return h("table", { class: "keys-table prog-table" },
        head ? h("thead", {}, h("tr", {}, head.map(function (t) { return h("th", { scope: "col", text: t }); }))) : null,
        h("tbody", {}, rows));
    };
    var shot = function (file, alt, cap, wide) {
      var src = safeImg("img/dye/" + file);
      return src ? h("figure", { class: "dye-shot" + (wide ? " dye-shot-wide" : "") },
        h("img", { src: src, alt: alt, loading: "lazy", decoding: "async" }), cap ? h("figcaption", { text: cap }) : null) : null;
    };
    var arr = function (v) { return Array.isArray(v) ? v : []; };
    var blanks = arr(D.blanks), molds = arr(D.blank_molds), colors = arr(D.colors), pats = arr(D.patterns);
    var styles = arr(D.styles), tiers = arr(D.tiers), levels = arr(D.levels);
    var per = D.supplies_per_color || 30;
    var white = blanks.filter(function (b) { return b.id === "white"; })[0] || {};
    var cream = blanks.filter(function (b) { return b.id === "cream"; })[0] || {};
    var pastels = blanks.filter(function (b) { return b.id !== "white" && b.id !== "cream"; });
    var starters = colors.filter(function (c) { return c.starter; }).map(function (c) { return c.name; });
    var groups = [];
    colors.forEach(function (c) {
      var g = groups.filter(function (x) { return x.name === c.group; })[0];
      if (!g) { g = { name: c.group, level: c.level, price: c.price, list: [] }; groups.push(g); }
      g.list.push(c.name);
    });
    var styleLv = function (id) { var s = styles.filter(function (x) { return x.id === id; })[0]; return s ? s.level : "?"; };
    var top = levels.length ? levels[levels.length - 1] : null;

    var sections = [
      ["start", "How it works", [
        h("p", { text: "Dye your own discs. Every disc you dye is one of a kind, with your name and its number on it." }),
        h("ol", {},
          h("li", { text: "In the Locker, open Bag, then Dye studio." }),
          h("li", { text: "Buy a dye blank on the Blanks page." }),
          h("li", { text: "On the Dye page, pick the blank, a pattern and your colors." }),
          h("li", { text: "Press Dye it and play a short mini-game. How well you play sets how good the dye comes out." })),
        shot("workbench.png", "The Dye page: five white blanks, the patterns, and Dye it 60 BB", "The Dye page. The button shows what the dye costs.", true),
        h("p", { text: "Dye never changes how a disc flies. A dyed disc wears like any other disc." })]],
      ["blanks", "Blanks", [
        h("p", { text: "Only dye blanks take dye. A blank is a plain premium disc made for dyeing. It costs the disc's price plus a blank fee, so it costs more than any disc in the shop." }),
        h("ul", {},
          h("li", { text: "White: +" + bb(white.premium) + ". Every color shows true on it." }),
          cream.name ? h("li", { text: "Cream: +" + bb(cream.premium) + ", from dye level " + cream.level + ". Colors come out a little softer." }) : null,
          pastels.length ? h("li", { text: pastels.map(function (b) { return b.name; }).join(", ") + ": +" + bb(pastels[0].premium) + ", from dye level " + pastels[0].level + ". They tint the dye." }) : null,
          h("li", { text: "You need the disc unlocked to buy its blank." })),
        molds.length ? table(molds.map(function (m) { return row([m.name, m.type, n(m.white), n(m.cream), n(m.pastel)], true); }),
          ["Blank", "Type", "White (" + cur + ")", "Cream", "Pastel"]) : null,
        shot("blanks.png", "The Blanks page", "The Blanks page.", true)]],
      ["colors", "Colors and costs", [
        h("p", { text: (starters.length ? "You start with " + starters.join(" and ") + ". " : "") + "Other colors you buy once and keep. The Pro Shop's Daily tab sells 3 a day, the same for everyone. Sundays go through every color in turn, so each one comes back." }),
        groups.length ? table(groups.map(function (g) {
          return row([g.name, g.level > 1 ? "Dye level " + g.level : "From the start", n(g.price), g.list.join(", ")], true);
        }), ["Colors", "Can buy at", "Price (" + cur + ")", "Which"]) : null,
        h("p", { text: "Each dye also costs " + bb(per) + " a color for supplies: " + bb(per * 2) + " for 2 colors, " + bb(per * 3) + " for 3. It's shown on the Dye it button." })]],
      ["games", "The mini-games", [
        h("p", { text: "Each pattern has its own game. You play one round for each color. Once you start, you can't quit." }),
        h("h3", { text: "Spin dye" }),
        shot("game_spin.png", "Spin dye: the disc turning and the pressure dial", null),
        h("p", { text: "Hold or tap Space (or the mouse) to pour. Keep the needle in the green. The green moves on its own, so chase it." }),
        h("h3", { text: "Fold dye" }),
        shot("game_fold.png", "Fold dye: the line running across the bar", null),
        h("p", { text: "A line runs across a bar. Press Space, Enter or click when it's in the green. Four folds a color. Miss and it folds at the wall." }),
        h("h3", { text: "Stencil" }),
        shot("game_stencil.png", "Stencil: laying the star stencil on the moving disc", null),
        h("p", { text: "The disc moves around. Follow it with the mouse or arrow keys, then click or press Space to lay the stencil on the outline. Then hold to dab dye through it. Every dab uses dye, even a miss. With 2 colors, the second one dyes around the shape." }),
        h("h3", { text: "Shaving cream" }),
        shot("game_cream.png", "Shaving cream: the guide swirl and the Start ring", null),
        h("p", { text: "Click or press Space to put the pick down on the Start ring. Then steer along the guide with WASD or the arrow keys. The disc spins and drifts, and sometimes turns the other way. Finish before the cream sets." })]],
      ["results", "Results", [
        h("p", { text: "Your score is 0 to 100, the average of your rounds. That sets the result. Your dye level and a pattern's stars help a little, and there's some luck." }),
        tiers.length ? table(tiers.map(function (t) {
          return row([t.name, t.from > 0 ? t.from + " or more" : "Under " + ((tiers[1] || {}).from || 45), "+" + n(t.xp) + " dye XP"], true);
        }), ["Result", "Score", "XP"]) : null,
        shot("tiers.png", "Spin Rings at each result: Smudged, Clean, Crisp, Masterpiece", "The same dye at each result.", true),
        h("p", { text: "A Masterpiece gets your initials on it." }),
        shot("result.png", "A finished dye: Masterpiece!", null, true)]],
      ["patterns", "Patterns", [
        h("p", { text: "You get more patterns as your dye level goes up. Four more come from goals. Use a pattern more and it earns stars, up to 5. Stars make good results a bit more likely." }),
        shot("patterns.png", "Every level pattern, a row for each technique", null, true),
        pats.length ? table(pats.map(function (p) {
          var c = arr(p.colors);
          return row([p.name, p.tech, c[0] === c[1] ? String(c[0]) : c[0] + "-" + c[1], p.goal ? p.goal : (p.level > 1 ? "Dye level " + p.level : "From the start")], true);
        }), ["Pattern", "Technique", "Colors", "How you get it"]) : null]],
      ["styles", "Stencil styles", [
        h("p", { text: "A stencil can have a style. Pick it on the Dye page." }),
        h("ul", {}, styles.map(function (s) {
          return h("li", { text: s.name + ": " + String(s.about || "").replace(/\.$/, "") + (s.level > 1 ? " (dye level " + s.level + ")" : "") + "." });
        })),
        h("p", { text: "Outline is the only time a stencil uses a third color. You can pick Outline first; Dye it waits until you pick Color 3. The Color 3 row only shows when the dye needs it." }),
        shot("styles.png", "The Star in each style: Plain, Outline, Second shape, Rays", null, true)]],
      ["levels", "Dye levels", [
        h("p", { text: "Every dye gives dye XP. Better results give more, and the first dye with a new pattern gives +" + (D.first_pattern_xp || 25) + " XP. Dye XP is separate from your golfer's XP." +
          (top ? " There are " + top.level + " dye levels. The top one makes you a " + (D.master_title || "Dye Master") + "." : "") }),
        levels.length ? table(levels.filter(function (l) { return l.level > 1; }).map(function (l) {
          return row(["Level " + l.level, n(l.total) + " XP", arr(l.opens).join(", ")], true);
        }), ["Dye level", "XP in all", "Opens"]) : null]],
      ["rules", "Good to know", [
        h("ul", {},
          h("li", { text: "A dyed disc can't be reordered. If it cracks, it goes to your trophy case as a dyed trophy." }),
          h("li", { text: "A disc lost in the water comes back after the round, like any disc." }),
          h("li", { text: "Other golfers see your dyes online, with who dyed them." }))]]
    ];
    if (!D.levels) {
      return [pageHead("Dye Studio", "Dye your own one-of-a-kind discs."), h("p", { class: "muted", text: "No dye studio info in this build yet." })];
    }
    return [
      pageHead("Dye Studio", "Buy a blank, pick a pattern and colors, and play a quick mini-game to dye a disc that's yours alone."),
      h("nav", { class: "panel toc", "aria-label": "On this page" },
        h("ul", {}, sections.map(function (s) {
          return h("li", {}, h("a", { href: "#/dye", text: s[1], onclick: function (e) {
            e.preventDefault();
            var el = document.getElementById("dy-" + s[0]);
            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
          } }));
        }))),
      sections.map(function (s) { return h("section", { class: "panel howto", id: "dy-" + s[0] }, h("h2", { text: s[1] }), s[2]); })
    ];
  }

  /* --- what's new --- */

  // Each playtest build's notes, newest first (guide.json "whats_new").
  function renderWhatsNew() {
    var builds = Array.isArray(DATA.whats_new) ? DATA.whats_new : [];
    var out = [pageHead("What's New", "What changed in each playtest build. Items marked Player request came from requests sent through this guide: thank you!")];
    if (!builds.length) { out.push(h("p", { class: "muted", text: "No notes yet." })); return out; }
    builds.forEach(function (b, i) {
      if (!b || typeof b !== "object") return;
      var when = "";
      if (typeof b.date === "string") {
        var dt = new Date(b.date + "T12:00:00");
        if (!isNaN(dt.getTime())) when = dt.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
      }
      var secs = Array.isArray(b.sections) ? b.sections : [];
      out.push(h("section", { class: "panel release" + (i === 0 ? " release-latest" : "") },
        h("h2", {}, "Version " + String(b.version || "?"), i === 0 ? [" ", h("span", { class: "chip chip-soon", text: "Latest" })] : null),
        when ? h("p", { class: "muted small", text: when }) : null,
        secs.map(function (sec) {
          var items = Array.isArray(sec.items) ? sec.items : [];
          if (!items.length) return null;
          return [h("h3", { text: String(sec.title || "") }),
            h("ul", { class: "release-list" }, items.map(function (it) {
              var text = typeof it === "string" ? it : String(it && it.text || "");
              return h("li", {}, text, it && it.request ? [" ", h("span", { class: "chip chip-request", text: "Player request" })] : null);
            }))];
        })));
    });
    return out;
  }

  /* --- how to play --- */

  // The controller table's lines: [what it does, action, action...] (the
  // buttons come from guide.json "howto.pad").
  var PAD_ROWS = [
    ["Aim, and launch angle", "aim_stick"],
    ["Start the meter, again to throw", "throw"],
    ["Set your power", "power_up", "power_down"],
    ["Hyzer or anhyzer", "hyzer", "anhyzer"],
    ["Nose up or down", "nose_up", "nose_down"],
    ["Step out left or right", "step_left", "step_right"],
    ["Tee pad: forward or back", "step_forward", "step_back"],
    ["Slower or faster disc", "disc_prev", "disc_next"],
    ["Switch between throws and putts", "throw_type"],
    ["Next throw or putt", "throw_prev", "throw_next"],
    ["Rangefinder", "rangefinder"],
    ["First person", "first_person"],
    ["Overhead view", "overhead"],
    ["Shot menu (hold: scorecard)", "shot_menu"],
    ["Back", "cancel"],
    ["Pause", "pause"]
  ];
  var PAD_NAMES = {
    all: { LS: "Left stick", L3: "Press left stick", R3: "Press right stick", Up: "D-pad up", Down: "D-pad down", Left: "D-pad left", Right: "D-pad right",
      "RS Up": "Right stick up", "RS Down": "Right stick down", "RS Left": "Right stick left", "RS Right": "Right stick right" },
    xbox: {},
    playstation: { A: "Cross", B: "Circle", X: "Square", Y: "Triangle", LB: "L1", RB: "R1", LT: "L2", RT: "R2", View: "Create", Menu: "Options" },
    switch: { A: "B", B: "A", X: "Y", Y: "X", LB: "L", RB: "R", LT: "ZL", RT: "ZR", View: "-", Menu: "+" }
  };
  // The buttons of `actions` on controller `set` as <kbd>s, each action's
  // first one ("Y + D-pad up" for two held together).
  function padKeys(pad, actions, set) {
    var out = [];
    actions.forEach(function (a) {
      var b = a === "aim_stick" ? ["LS"] : ((pad[a] || [])[0] || []);
      if (!b.length) return;
      if (out.length) out.push(" / ");
      b.forEach(function (t, j) {
        if (j) out.push(" + ");
        out.push(h("kbd", { text: PAD_NAMES[set][t] || PAD_NAMES.all[t] || t }));
      });
    });
    return h("span", { class: "keys" }, out);
  }

  // The keys and numbers come from the game (guide.json "howto"); the words
  // around them are written here.
  function renderHowTo() {
    var ht = DATA.howto && typeof DATA.howto === "object" ? DATA.howto : {};
    var keys = Array.isArray(ht.keys) ? ht.keys : [];
    var throws = Array.isArray(ht.throws) ? ht.throws : [];
    var skills = Array.isArray(ht.skills) ? ht.skills : [];
    var str = function (v, dflt) { return typeof v === "string" && v ? v : dflt; };
    var cap = function (t) { return t.charAt(0).toUpperCase() + t.slice(1); };
    var circle = str(ht.circle, "33 ft"), stepOut = str(ht.step_out, "3 ft"), maxWind = str(ht.max_wind, "12 mph");

    // An action's default keys as <kbd>s ("A" or "Space / Enter").
    function k(id) {
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].id === id && Array.isArray(keys[i].keys) && keys[i].keys.length) {
          var out = [];
          keys[i].keys.forEach(function (t, j) { if (j) out.push(" / "); out.push(h("kbd", { text: String(t) })); });
          return h("span", { class: "keys" }, out);
        }
      }
      return h("kbd", { text: "?" });
    }
    function p() { return h.apply(null, ["p", {}].concat(Array.prototype.slice.call(arguments))); }
    function li() { return h.apply(null, ["li", {}].concat(Array.prototype.slice.call(arguments))); }

    var sections = [
      ["basics", "The basics", [
        p("Each hole starts on the tee pad. Get your disc into the basket's chains in as few throws as you can: every throw is a stroke, and out of bounds, water and missed mandos each add one more. Lowest total for the round wins."),
        p("New to the game? How to play teaches it in ", String(ht.lesson_steps || (Array.isArray(ht.lessons) ? ht.lessons.length : "")), " short steps: ", (Array.isArray(ht.lessons) ? ht.lessons : []).join(", "), ". Practice mode is the place to try things with no score kept.")]],
      ["throw", "Aim and throw", [
        h("ol", { class: "steps" },
          li(h("strong", { text: "Aim. " }), "Hold ", k("aim"), " and drag left or right, or hold ", k("aim_left"), " / ", k("aim_right"), ". ", k("reset_aim"), " aims back at the basket."),
          li(h("strong", { text: "Set your power. " }), "Roll the mouse wheel, or hold ", k("power_down"), " / ", k("power_up"), ". The power meter is painted with the ground each power lands on (green is inside the putting circle, blue is water, stripes are out of bounds), and a little basket marks the power that reaches the pin in calm air. The top of the bar is your own full throw, and the bar gets taller as you raise Power. The lines on it show the power each disc speed needs. Arrows at the top mean more power won't go any farther."),
          li(h("strong", { text: "Throw. " }), "Press ", k("throw"), " to start the meter, and again to let go. Stop the needle inside the yellow release range (the sweet spot) and the disc flies the line you see. Outside it, the throw goes wild: the further out, the worse. Softer throws have a wider yellow range.")),
        p("Bushes go see-through around your golfer. Your line turns red where it hits a bush within 10 ft of you."),
        p("The white notch on the power bar is the disc's own sweet spot: thrown there, it flies true to its flight numbers. Softer, it fades sooner; harder, it turns more. Faster discs need more arm: if you can't throw a disc that fast yet, its notch isn't on your bar, so pick a slower disc or put points in Power."),
        p("Hold ", k("fine"), " for fine control of the mouse, the wheel and the keys.")]],
      ["angle", "Hyzer, anhyzer and launch angle", [
        p("Hold ", k("hyzer"), " to tilt the disc to hyzer, and ", k("anhyzer"), " for anhyzer. For a right-handed backhand, hyzer curves left and anhyzer curves right; a forehand does the opposite."),
        p("Launch angle is how high the throw starts: hold ", k("aim"), " and drag up or down, or hold ", k("loft_up"), " / ", k("loft_down"), ". Throw higher to clear a bush, lower to stay under branches.")]],
      ["nose", "Nose up and nose down", [
        p("Hold ", k("nose_up"), " to tip the disc's nose up, and ", k("nose_down"), " to tip it down. It works on backhands, forehands, kneeling throws and putts."),
        p("Nose down: low and fast, good into a headwind. Nose up: high and soft, fades early, comes up short. Works on putts too, just less.")]],
      ["types", "Throws and putts", [
        h("figure", { class: "flight-art" },
          h("span", { class: "flight-line", "aria-hidden": "true" }),
          h("button", { type: "button", class: "lost-disc flight-disc", "data-lost": "throws", "aria-label": "Something is lying in the grass" })),
        p("Press ", k("throw_type"), " for the next throw type (Shift with it goes back), or click its button. Pick a disc with the number keys (your bag goes slowest to fastest), ", k("disc_prev"), " / ", k("disc_next"), ", or a click."),
        h("dl", { class: "throw-list" }, throws.filter(function (t) { return !t.putt; }).map(function (t) {
          var dflt = t.id === "forehand" ? "Sidearm, palm up: it spins the other way to a backhand, so a right-hander's forehand turns left and fades right."
            : "The standard throw. A right-hander's backhand spins clockwise: it turns right, then fades left.";
          return [h("dt", { text: str(t.name, "") }), h("dd", { text: cap(str(t.about, dflt)).replace(/\(RH\)/g, "(right-handed)") })];
        })),
        p("The Tomahawk is also called a Hammer. Pick the name you like in Settings, under Gameplay, Throw name."),
        h("h3", { text: "Putts" }),
        h("dl", { class: "throw-list" }, throws.filter(function (t) { return t.putt; }).map(function (t) {
          return [h("dt", { text: str(t.name, "") }), h("dd", { text: cap(str(t.about, "")) })];
        }))]],
      ["putting", "Putting", [
        p("Close to the basket the game switches to your last putting stance. Roll the wheel until the basket's band on the power bar turns green: those are the powers that reach the chains. The ring at the end of your line turns green when the putt goes in, stays white when it isn't there yet, and is red when it can't go in."),
        p("Press ", k("throw"), " to start the needle and ", k("throw"), " again in the yellow. Green ring, needle in the yellow, no wind: it's in. A jump putt has a stop first: jump in the blue, then let go in the yellow."),
        p("The green marks just outside the yellow are the chains: a little off, but still caught. Further out than that, the putt misses. The yellow gets smaller the further out you are. Your Accuracy skill, and putting with a putter, make it bigger."),
        p("The putting circle reaches ", circle, " from the basket, and the jump putt is only allowed outside it.")]],
      ["stepping", "Stepping out and the tee pad", [
        p(k("step_left"), " / ", k("step_right"), " step you out to the left or right of your lie: press again to go further (up to ", stepOut, "), the other way to come back. Your front foot stays planted behind your marker and you pivot round it, so you can throw round a tree that's right in front of you."),
        p("On the tee pad you can move across it, and ", k("step_forward"), " / ", k("step_back"), " move you forward to the front edge or back along it.")]],
      ["wind", "Wind", [
        p("The arrow under the compass points the way the wind blows, as you're looking, and the number is its speed (up to ", maxWind, "). Each hole gets one wind when it starts, and it doesn't change during the hole. Every golfer on the card throws in the same wind, online too."),
        p("Aim a little into the wind. Spin putts and straddle putts hold their line in the wind; push putts and turbo putts drift with it. The line you see while aiming is for calm air: the wind is yours to judge.")]],
      ["numbers", "Flight numbers and stability", [
        h("dl", { class: "throw-list" },
          h("dt", { text: "Speed" }), h("dd", { text: "How fast the disc must be thrown to fly as rated. Higher speed goes further, but needs more arm." }),
          h("dt", { text: "Glide" }), h("dd", { text: "How well it stays in the air." }),
          h("dt", { text: "Turn" }), h("dd", { text: "How much it drifts right early in the flight (right-handed backhand). More negative turns more." }),
          h("dt", { text: "Fade" }), h("dd", { text: "How hard it hooks left at the end of the flight. Higher fades more." })),
        p("Every disc in the guide is labeled by its turn and fade together: Understable when turn plus fade is below 0, or the turn is -2 or lower; Overstable when turn plus fade is 3 or more; Stable otherwise. So a 0 / 0 disc flies straight and is Stable. Worn discs turn more and fade less (see the ", h("a", { href: "#/wear", text: "Wear page" }), ").")]],
      ["penalties", "Out of bounds, water and mandos", [
        h("ul", {},
          li(h("strong", { text: "Out of bounds: " }), "+1 stroke. You play on from where the disc went out."),
          li(h("strong", { text: "Water: " }), "+1 stroke, and the disc is lost for the rest of the round (you get it back after). A found disc sinks for good. The disc retriever accessory fishes a disc back out."),
          li(h("strong", { text: "Mandos: " }), "a sign on a tree, rock or structure with an arrow. The disc must pass on the side the arrow points to. Miss it and it's +1 stroke, and you throw from the drop zone (or beside the mando if there isn't one)."),
          li(h("strong", { text: "Drop zones: " }), "a blue ring marked DZ with a blue post. On some holes you play from it after water or out of bounds; on others you choose: the drop zone, where the disc went out, or a re-throw from your last lie. ", k("aim_left"), " / ", k("aim_right"), " pick, ", k("throw"), " plays from there.")),
        p("Press ", k("map"), " for the hole map: it shows mandos, drop zones and out of bounds.")]],
      ["skills", "Skills", [
        p("Your golfer has four skills. You start with ", String(ht.skill_start || 9), " points, earn more as you level up, and can move them between skills any time in the Locker. No skill goes past 10 until all four have 10; one skill can reach ", String(ht.skill_max || 22), "."),
        h("dl", { class: "throw-list" }, skills.map(function (s) { return [h("dt", { text: str(s.name, "") }), h("dd", { text: str(s.about, "") })]; })),
        h("h3", { text: "Throw levels" }),
        p("Every throw and putt has a level, 1 to 5. They all start at 1. Higher levels use more of your Power, Control and Accuracy."),
        h("ul", {}, [["1", "50%", ""], ["2", "65%", "225"], ["3", "80%", "675"], ["4", "90%", "1,500"], ["5", "100%", "3,000"]].map(function (l) {
          return li(h("strong", { text: "Level " + l[0] + ": " }), l[1] + (l[2] ? " (" + l[2] + " XP)" : ""));
        })),
        p("You get XP when you hit the yellow. Harder throws and longer putts give more. Practice, the driving range and challenges give half. Perfect throw gives none."),
        p("Your levels are in Locker > Progress > Skills.")]],
      ["help", "Help in the game", [
        h("ul", {},
          li(k("help"), ": the help panel, which explains what's on the screen."),
          li(k("controls"), ": the controls card with every key."),
          li(k("hud_mode"), ": tap for the disc's details, hold for the scorecard."),
          li(k("map"), " hole map, ", k("rangefinder"), " rangefinder (if you carry one; at level 2 it also shows what the distance plays like uphill or downhill, at level 3 with the wind too), ", k("contours"), " contour lines, ", k("overhead"), " overhead view, ", k("free_view"), " free view (fly the camera around)."),
          li(k("feedback"), ": send feedback or report a bug, anywhere in the game. It's on the main menu too."),
          li(k("first_person"), " first person for any throw (putts always are)."),
          li("Hold the right mouse button to look around before a throw (it snaps back when you let go); after the throw, hold it to orbit."),
          li("Codes and gifts wait in Locker > Account > Open rewards."))]],
      ["practice", "Practice mode", [
        h("ul", {},
          li("Click the wind indicator to open the wind editor: Calm for no wind, Random, or set the direction and speed yourself. ", k("new_wind"), " rolls a new wind."),
          li(k("restart"), " puts you back on the spot to throw again; ", k("place_golfer"), " opens the map to stand anywhere."),
          li(k("hand"), " switches between right- and left-handed."),
          li("Discs that go in the water come straight back to your bag.")),
        h("h3", { text: "Driving range" }),
        p("Pick Driving range on the Practice page for a flat, marked field. Throw as much as you like: each throw shows how far it went, how far to the side and how high. A list compares the discs you've thrown.")]],
      ["challenges", "Challenges", [
        p("Four challenges, from the main menu. Everyone gets the same layouts, and they change every Monday, with a new weekly leaderboard."),
        h("dl", { class: "throw-list" },
          h("dt", { text: "Putting Ladder" }), h("dd", { text: "Make the putt, step back 5 ft, and go again." }),
          h("dt", { text: "Target Toss" }), h("dd", { text: "Hit all five rings. Then they shrink and move back." }),
          h("dt", { text: "Long Drive" }), h("dd", { text: "Throw past the line and stay in the fairway." }),
          h("dt", { text: "Approach Pro" }), h("dd", { text: "Land it close to the basket. Hit it and step back." })),
        p("Each one has a bronze, silver and gold medal. Medals pay Birdie Bucks, and silver gives a skill point. Gold in all four unlocks the Scorecard pencil in the Pro Shop.")]],
      ["keys", "All keys", [
        p("These are the defaults. Change any of them in the game's Settings, under Controls, Keys and mouse."),
        h("table", { class: "keys-table" },
          h("tbody", {}, keys.filter(function (x) { return !/^disc_[0-9]$/.test(x.id) || x.id === "disc_1"; }).map(function (x) {
            var label = x.id === "disc_1" ? "Discs 1-9" : str(x.name, x.id);
            return h("tr", {}, h("th", { scope: "row", text: label }), h("td", {}, x.id === "disc_1" ? h("kbd", { text: "1-9" }) : k(x.id)));
          })))]],
      ht.pad ? ["controller", "Controller", [
        p("The whole game works with a controller: menus, throwing and typing. The game shows your controller's own buttons as soon as you use it. These are the defaults; change them in Settings, under Controls."),
        h("div", { class: "table-scroll" }, h("table", { class: "keys-table" },
          h("thead", {}, h("tr", {}, ["", "Xbox", "PlayStation", "Switch"].map(function (t) { return h("th", { scope: "col", text: t }); }))),
          h("tbody", {}, PAD_ROWS.map(function (r) {
            return h("tr", {}, h("th", { scope: "row", text: r[0] }), ["xbox", "playstation", "switch"].map(function (set) { return h("td", {}, padKeys(ht.pad, r.slice(1), set)); }));
          })))),
        p("The Steam Deck uses the Xbox buttons, with L1, R1, L2 and R2 for the bumpers and triggers. The shot menu has the rest: reset the aim, hole map, free view, photo mode, contour lines, help, the controls card, quick chat, timeout and the practice tools.")]] : null
    ].filter(Boolean);

    return [
      pageHead("How to Play", "Aiming, throwing, putting, wind and the rules, with the game's own keys and numbers."),
      h("nav", { class: "panel toc", "aria-label": "On this page" },
        h("ul", {}, sections.map(function (s) {
          return h("li", {}, h("a", { href: "#/howto", "data-jump": s[0], text: s[1], onclick: function (e) {
            e.preventDefault();
            var el = document.getElementById("ht-" + s[0]);
            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
          } }));
        }))),
      sections.map(function (s) {
        return h("section", { class: "panel howto", id: "ht-" + s[0] }, h("h2", { text: s[1] }), s[2]);
      })
    ];
  }

  /* --- achievements --- */

  // Fill a {placeholder} in an achievement's text from the matching disc's
  // unlock line ("Earn <name> (<how>) to unlock"), if there is one.
  function achievementHow(a) {
    var how = a.how || "";
    if (!/\{[a-z_]+\}/.test(how)) return how;
    var prefix = "Earn " + a.name + " (";
    for (var i = 0; i < DATA.discs.length; i++) {
      var u = DATA.discs[i].unlock || "";
      if (u.indexOf(prefix) === 0) {
        var end = u.lastIndexOf(")");
        if (end > prefix.length) {
          var s = u.slice(prefix.length, end);
          return s.charAt(0).toUpperCase() + s.slice(1);
        }
      }
    }
    return how.replace(/\{[a-z_]+\}/g, "").replace(/\s+/g, " ").trim();
  }

  // One reward line: a disc links to its page, a look shows its picture and
  // tier, anything else (accessory, bag, card decoration) says what it is.
  function rewardItem(r) {
    var kind = typeof r.kind === "string" ? r.kind : "";
    var name = typeof r.name === "string" ? r.name : "";
    if (kind === "disc") {
      var d = discById(r.disc) || discByName(name);
      return h("li", { class: "reward" }, h("span", { class: "reward-kind", text: "Disc" }),
        d ? h("a", { href: "#/discs/" + encodeURIComponent(d.id), text: name }) : name);
    }
    if (kind === "look") return null;   // reward looks are secret: never on the site
    return h("li", { class: "reward" }, h("span", { class: "reward-kind", text: kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Reward" }), name);
  }

  function rewardList(a) {
    var rs = Array.isArray(a.rewards) ? a.rewards.filter(function (r) { return !r || r.kind !== "look"; }) : null;
    if (!rs) {   // older data: disc names only
      return h("p", { class: "gives" }, h("strong", { text: "Gives: " }),
        a.gives && a.gives.length ? rewardNodes(a.gives) : h("span", { class: "muted", text: "nothing" }));
    }
    if (!rs.length) return h("p", { class: "gives muted", text: "The achievement itself, no item." });
    return h("ul", { class: "reward-list" }, rs.map(rewardItem));
  }

  function renderAchievements() {
    var goals = DATA.goals;
    var out = [
      pageHead("Achievements", "What to do to earn each achievement and long-term goal, and everything it gives: discs, accessories and card decorations."),
      h("ul", { class: "ach-list" }, DATA.achievements.map(function (a) {
        return h("li", { class: "panel ach" },
          h("h3", { text: a.name }),
          h("p", { text: achievementHow(a) }),
          rewardList(a));
      }))
    ];
    if (goals.length) {
      out.push(h("h2", { id: "goals", text: "Long-term goals" }),
        h("p", { class: "muted", text: "Bigger milestones that build up over many rounds, in three tiers: Regular, Veteran and Master." }));
      ["Regular", "Veteran", "Master"].forEach(function (tier) {
        var list = goals.filter(function (g) { return g.tier === tier; });
        if (!list.length) return;
        var col = safeColor(list[0].tier_color);
        out.push(h("h3", { class: "goal-tier", style: col ? { "--tier": col } : null, text: tier }),
          h("ul", { class: "ach-list" }, list.map(function (g) {
            return h("li", { class: "panel ach goal", style: col ? { "--tier": col } : null },
              h("h3", { text: g.name }),
              h("p", { text: g.how || "" }),
              rewardList(g));
          })));
      });
    }
    return out;
  }

  /* --- requests --- */

  // The request form on a page of its own.
  function renderAsk() {
    return [
      pageHead("Send a Request", "Something you'd love to see in Disc Golf Party? A feature, a new disc, a type of hole, a whole course? Tell us here."),
      h("p", { text: "Requests are read by the developer. Not every idea makes it in, but every one is read. One idea per request works best." }),
      h("div", { class: "req-form" }, requestForm()),
      h("p", {}, "Wondering if someone asked already? See the ", h("a", { href: "#/requests", text: "open requests" }), " and the ", h("a", { href: "#/finished", text: "finished ones" }), ".")
    ];
  }

  // Open requests: received or on the ideas list, newest first.
  function renderRequests() {
    var list = h("div", {}, h("p", { class: "muted", text: "Loading..." }));
    loadRequests(list, false);
    return [
      pageHead("Open Requests", "Requests waiting for a look or on the ideas list, newest first. Ask about one by its number."),
      h("p", {}, h("a", { class: "btn btn-primary", href: "#/ask", text: "Send a request" })),
      list
    ];
  }

  // Finished requests: built, newest build first, then already in the game.
  function renderFinished() {
    var list = h("div", {}, h("p", { class: "muted", text: "Loading..." }));
    loadRequests(list, true);
    return [
      pageHead("Finished Requests", "Requests players sent that are now in the game. Thank you for every one!"),
      list,
      h("p", {}, h("a", { class: "btn btn-primary", href: "#/ask", text: "Send a request of your own" }))
    ];
  }

  var REQ_STATUS = {
    built: ["Built", "Built in the game"],
    in_game: ["Already in the game", "Already in the game"],
    ideas: ["On the ideas list", "On the ideas list"],
    received: ["Received", "Received and read"]
  };

  function reqNum(r) { return parseInt(String(r.num).slice(1), 10) || 0; }

  // One request's card.
  function requestItem(r) {
    var st = REQ_STATUS[r.status] || REQ_STATUS.received;
    var ver = r.status === "built" && typeof r.version === "string" && r.version ? " in " + r.version : "";
    return h("li", { class: "panel req-item req-" + (REQ_STATUS[r.status] ? r.status : "received") },
      h("div", { class: "req-head" },
        h("span", { class: "req-num", text: String(r.num || "") }),
        h("strong", { text: String(r.title || "") }),
        h("span", { class: "chip req-status", text: st[0] + ver })),
      typeof r.note === "string" && r.note ? h("p", { text: r.note }) : null,
      h("p", { class: "muted small", text: (r.type === "feature" ? "Feature" : "Other") + (r.at ? " - sent " + r.at : "") }));
  }

  // The rows come from data/requests.json (kept in step with the
  // developer's list), fetched when the page opens.
  function loadRequests(box, finishedOnly) {
    var isDone = function (r) { return r.status === "built" || r.status === "in_game"; };
    fetch("data/requests.json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) {
        var rows = j && Array.isArray(j.requests) ? j.requests.filter(function (r) { return r && typeof r === "object"; }) : [];
        rows.sort(function (a, b) { return reqNum(b) - reqNum(a); });
        var pick;
        if (finishedOnly) {
          var built = rows.filter(function (r) { return r.status === "built"; });
          built.sort(function (a, b) {
            var va = String(a.version || ""), vb = String(b.version || "");
            return va === vb ? reqNum(b) - reqNum(a) : (va < vb ? 1 : -1);
          });
          pick = built.concat(rows.filter(function (r) { return r.status === "in_game"; }));
        } else {
          pick = rows.filter(function (r) { return !isDone(r); });
        }
        clear(box);
        var list = h("ol", { class: "req-list" });
        pick.forEach(function (r) { append(list, requestItem(r)); });
        if (!pick.length) append(list, h("li", { class: "muted", text: finishedOnly ? "None finished yet." : (rows.length ? "None open right now." : "No requests yet.") }));
        append(box, list);
        if (typeof j.updated === "string" && j.updated) append(box, h("p", { class: "muted small", text: "Updated " + j.updated + "." }));
      })
      .catch(function () {
        clear(box);
        append(box, h("p", { class: "muted", text: "The list couldn't be loaded right now." }));
      });
  }

  function renderNotFound() {
    return [pageHead("Not found", "That page isn't in the guide."), h("a", { class: "btn", href: "#/", text: "Go home" })];
  }

  /* ---------- router ---------- */

  function parseRoute() {
    var hash = location.hash.replace(/^#\/?/, "");
    var parts = hash.split("/").filter(Boolean).map(function (p) {
      try { return decodeURIComponent(p); } catch (e) { return p; }
    });
    return { page: parts[0] || "home", id: parts[1] || null, sub: parts[2] || null };
  }

  // Each page sits in one room of the clubhouse; a room with more than one
  // page shows them as tabs under the header.
  var ROOMS = {
    clubhouse: [["home", "Clubhouse", "#/"]],
    shop: [["discs", "Discs", "#/discs"], ["compare", "Compare", "#/compare"], ["looks", "Looks", "#/looks"], ["wear", "Wear", "#/wear"], ["dye", "Dye Studio", "#/dye"]],
    map: [["courses", "Courses", "#/courses"]],
    caddie: [["howto", "How to Play", "#/howto"], ["progression", "Progression", "#/progression"], ["achievements", "Achievements", "#/achievements"]],
    board: [["whatsnew", "What's New", "#/whatsnew"], ["issues", "Known Issues", "#/issues"], ["requests", "Open Requests", "#/requests"], ["finished", "Finished Requests", "#/finished"], ["ask", "Send a Request", "#/ask"]],
    locals: [["locals", "Locals", "#/locals"]]
  };
  function roomOf(page) {
    for (var r in ROOMS) if (ROOMS[r].some(function (p) { return p[0] === page; })) return r;
    return null;
  }

  var TITLES = { locals: "Locals", home: "Home", howto: "How to Play", whatsnew: "What's New", progression: "Progression", issues: "Known Issues", discs: "Discs", compare: "Compare", looks: "Looks", wear: "Wear", dye: "Dye Studio", courses: "Courses", achievements: "Achievements", requests: "Open Requests", finished: "Finished Requests", ask: "Send a Request" };

  var ROOM_NAMES = { shop: "Pro Shop", map: "Course Map", caddie: "Caddie Book", board: "The Board", locals: "Locals" };
  var PAGE_NOTES = {
    discs: "Every disc and its flight", compare: "Up to four side by side", looks: "Colors, finishes, rarity", wear: "Worn discs and cracks", dye: "Dye your own discs",
    howto: "Aim, throw, putt, the rules", progression: "Bucks, XP, levels, gear", achievements: "Discs you earn, not buy",
    whatsnew: "Each playtest build", issues: "Bugs we know about", requests: "Waiting for a look", finished: "Now in the game", ask: "Ask for something new",
    locals: "Who plays where"
  };

  // The room's pages down the left side, like the Locker's rail in the
  // game. The Course Map lists its courses instead. The Clubhouse has none.
  function setTabs(pageKey) {
    var parts = String(pageKey || "").split("/");
    var page = parts[0], id = parts[1] || null;
    var room = roomOf(page);
    var links = document.querySelectorAll(".tabs a");
    for (var i = 0; i < links.length; i++) {
      if (links[i].getAttribute("data-room") === room) links[i].setAttribute("aria-current", "page");
      else links[i].removeAttribute("aria-current");
    }
    var rail = document.getElementById("rail"), list = document.getElementById("subtabs"), title = document.getElementById("rail-title");
    if (!rail || !list) return;
    clear(list);
    var items = [];
    if (room === "map" && DATA) {
      items.push(["#/courses", "All courses", plural(DATA.courses.length, "course", "courses"), !id]);
      DATA.courses.forEach(function (c) {
        items.push(["#/courses/" + encodeURIComponent(c.id), c.name, c.playable && !c.coming_soon ? c.level : "Coming soon", c.id === id]);
      });
    } else if (room && room !== "clubhouse") {
      ROOMS[room].forEach(function (p) { items.push([p[2], p[1], PAGE_NOTES[p[0]] || "", p[0] === page]); });
    }
    rail.hidden = !items.length;
    document.body.classList.toggle("has-rail", items.length > 0);
    if (title) title.textContent = ROOM_NAMES[room] || "";
    items.forEach(function (it) {
      list.appendChild(h("li", {}, h("a", { href: it[0], "aria-current": it[3] ? "page" : null },
        h("span", { class: "rail-name", text: it[1] }), it[2] ? h("span", { class: "rail-note", text: it[2] }) : null)));
    });
  }

  function render(force) {
    if (!DATA) return;
    var r = parseRoute();
    var pageKey = r.page + ((r.page === "courses" || r.page === "compare") && r.id ? "/" + r.id : "");

    // Opening or closing a disc only touches the modal, not the grid.
    if (r.page === "discs") {
      if (lastPage !== "discs" || force) {
        mount(renderDiscs(), "discs", "Discs");
      }
      if (r.id) {
        var d = discById(r.id);
        if (d) { openModal(discDetail(d), d.name); document.title = d.name + " - Disc Golf Party Clubhouse"; }
        else { history.replaceState(null, "", "#/discs"); closeModal(); }
      } else {
        if (modal.open) { modalFromApp = false; closeModal(); }
        document.title = "Discs - Disc Golf Party Clubhouse";
      }
      return;
    }
    if (modal.open) { modalFromApp = false; closeModal(); }
    if (pageKey === lastPage && !force) { jumpToHole(r); return; }

    var content, title;
    switch (r.page) {
      case "home": content = renderHome(); title = null; break;
      case "howto": content = renderHowTo(); title = "How to Play"; break;
      case "whatsnew": content = renderWhatsNew(); title = "What's New"; break;
      case "progression": content = renderProgression(); title = "Progression"; break;
      case "issues": content = renderIssues(); title = "Known Issues"; break;
      case "compare": content = renderCompare(r.id); title = "Compare Discs"; break;
      case "looks": content = renderLooks(); title = "Looks"; break;
      case "wear": content = renderWear(); title = "Wear"; break;
      case "dye": content = renderDye(); title = "Dye Studio"; break;
      case "courses":
        if (r.id) { var c = courseById(r.id); content = renderCourse(r.id); title = c ? c.name : "Not found"; }
        else { content = renderCourses(); title = "Courses"; }
        break;
      case "achievements": content = renderAchievements(); title = "Achievements"; break;
      case "requests": content = renderRequests(); title = "Open Requests"; break;
      case "finished": content = renderFinished(); title = "Finished Requests"; break;
      case "ask": content = renderAsk(); title = "Send a Request"; break;
      case "locals": content = renderLocals(); title = "Locals"; break;
      default: content = renderNotFound(); title = "Not found";
    }
    mount(content, pageKey, title);
    jumpToHole(r);
  }

  // "#/courses/<course>/<hole>" opens the course page at that hole's card
  // (the Hole of the week links here) and gives the card a short glow.
  function jumpToHole(r) {
    if (r.page !== "courses" || !r.id || !r.sub) return;
    var el = document.getElementById("hole-" + r.sub);
    if (!el) return;
    el.setAttribute("tabindex", "-1");
    el.scrollIntoView({ block: "start" });
    el.focus({ preventScroll: true });
    el.classList.remove("hole-picked");
    void el.offsetWidth;
    el.classList.add("hole-picked");
  }

  function mount(content, pageKey, title) {
    clear(main);
    append(main, content);
    lastPage = pageKey;
    setTabs(pageKey);
    document.title = (title ? title + " - " : "") + "Disc Golf Party Clubhouse";
    if (!firstRender) {
      window.scrollTo(0, 0);
      var h1 = main.querySelector("h1");
      if (h1) h1.focus({ preventScroll: true });
    }
    firstRender = false;
  }

  // Disc cards push a history entry so Back closes the panel.
  document.addEventListener("click", function (ev) {
    var a = ev.target.closest && ev.target.closest("a[href^='#/discs/']");
    if (a && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && ev.button === 0) modalFromApp = true;
  });

  window.addEventListener("hashchange", function () { render(false); });

  /* ---------- start ---------- */

  // The header stays on screen: tell the CSS how tall it is, so jump links
  // and the rail stop just under it (it is taller on phones).
  (function () {
    var hd = document.querySelector(".site-header");
    if (!hd) return;
    function setH() { document.documentElement.style.setProperty("--header-h", Math.ceil(hd.getBoundingClientRect().height) + "px"); }
    setH();
    if (window.ResizeObserver) new ResizeObserver(setH).observe(hd);
    else window.addEventListener("resize", setH);
  })();

  function showError(msg) {
    clear(main);
    main.appendChild(h("div", { class: "error-box", role: "alert" },
      h("h1", { text: "The guide couldn't load" }),
      h("p", { text: msg })));
  }

  fetch("data/guide.json", { cache: "no-cache" })
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(function (json) {
      DATA = json;
      ["brands", "discs", "courses", "achievements", "goals"].forEach(function (k) { if (!Array.isArray(DATA[k])) DATA[k] = []; });
      var vt = document.getElementById("version-tag");
      if (vt && DATA.game_version) vt.textContent = "Game v" + DATA.game_version;
      var fd = document.getElementById("footer-data");
      if (fd && DATA.game_version) fd.textContent = "Data from game version " + DATA.game_version + ".";
      render(true);
    })
    .catch(function (e) {
      showError("Please refresh the page. (" + (e && e.message ? e.message : "unknown error") + ")");
    });
})();
