/**
 * Disc Golf Party guide - feedback receiver (Google Apps Script web app).
 *
 * Paste this into the "Disc Golf Party - Requests and Feedback" sheet:
 * Extensions > Apps Script. Then Deploy > New deployment > Web app,
 * Execute as: Me, Who has access: Anyone. The /exec URL goes into
 * js/config.js (FEEDBACK_URL).
 *
 * The guide posts form fields (x-www-form-urlencoded). Each post becomes one
 * row in "Site reviews" or "Site requests" (both tabs are made on first use).
 * The game's own feedback screen (F1) posts kind=game: one row in "Game
 * feedback", or in "Game feedback (test)" when a dev build sends test=1.
 * Nothing is ever read back out through this script.
 *
 * After changing this file: Deploy > Manage deployments > the pencil on the
 * web app > Version: New version > Deploy. That keeps the same /exec URL.
 * ("New deployment" would make a new URL: don't use it.)
 */

var REVIEWS = "Site reviews";
var REQUESTS = "Site requests";
var REVIEW_COLS = ["Received", "Game version", "Name", "Type", "Id", "Item", "Vote", "Why", "Page"];
var REQUEST_COLS = ["Received", "Game version", "Name", "Request type", "Title", "Details", "Page", "Status (Never fills in)"];

var GAME = "Game feedback";
var GAME_TEST = "Game feedback (test)";
var GAME_COLS = ["Received", "Game version", "Category", "Description", "Name", "Discord", "How often",
  "Fun (1-5)", "Hole vote", "Course", "Hole", "Throw", "Disc", "Mode", "Input", "Device", "Graphics card",
  "Screen", "Frame rate", "Build", "After a crash", "Sender", "Log start", "Log end", "Status (Never fills in)"];
var GAME_CATEGORIES = ["idea", "feedback", "small bug", "big bug", "can't play"];
var BUG_CATEGORIES = ["small bug", "big bug", "can't play"];
var OFTEN = ["once", "sometimes", "every time"];
var GAME_PER_SENDER = 6; // posts from one game install per 10 minutes

var ITEM_TYPES = ["disc", "course", "hole"];
var VOTES = ["like", "dislike"];
var REQUEST_TYPES = ["feature", "disc", "hole type", "course", "other"];
var MAX = { name: 40, why: 1000, title: 120, details: 2000, id: 60, item: 80, version: 20, page: 80,
  description: 2000, discord: 40, fact: 80, logStart: 4000, logEnd: 40000 }; // a cell holds 50,000 characters
var PER_MINUTE = 30; // all posts together, a rough flood guard

function doPost(e) {
  try {
    var p = (e && e.parameter) || {};
    if (clean(p.website, 200) !== "") return reply(true, "ok"); // honeypot: bots fill it, say nothing
    if (!rateOk()) return reply(false, "busy");
    var kind = clean(p.kind, 20);
    var common = {
      version: clean(p.game_version, MAX.version),
      name: clean(p.name, MAX.name) || "Anonymous",
      page: clean(p.page, MAX.page)
    };
    if (kind === "review") return review(p, common);
    if (kind === "request") return request(p, common);
    if (kind === "game") return game(p, common);
    return reply(false, "unknown kind");
  } catch (err) {
    return reply(false, "error");
  }
}

function doGet() {
  return reply(true, "Disc Golf Party feedback is open. Use the guide to send it.");
}

function review(p, c) {
  var type = clean(p.item_type, 10).toLowerCase();
  var vote = clean(p.vote, 10).toLowerCase();
  var id = clean(p.item_id, MAX.id);
  var why = clean(p.why, MAX.why);
  if (ITEM_TYPES.indexOf(type) < 0) return reply(false, "bad type");
  if (VOTES.indexOf(vote) < 0) return reply(false, "bad vote");
  if (!/^[a-z0-9_]+(:\d{1,2})?$/.test(id)) return reply(false, "bad id");
  if (junk(why)) return reply(false, "junk");
  sheet(REVIEWS, REVIEW_COLS).appendRow([new Date(), c.version, c.name, type, id,
    clean(p.item_name, MAX.item), vote, why, c.page].map(safe));
  return reply(true, "thanks");
}

function request(p, c) {
  var type = clean(p.request_type, 20).toLowerCase();
  var title = clean(p.title, MAX.title);
  var details = clean(p.details, MAX.details);
  if (REQUEST_TYPES.indexOf(type) < 0) return reply(false, "bad request type");
  if (title.length < 3) return reply(false, "title too short");
  if (junk(title) || junk(details)) return reply(false, "junk");
  sheet(REQUESTS, REQUEST_COLS).appendRow([new Date(), c.version, c.name, type, title,
    details, c.page, "New"].map(safe));
  return reply(true, "thanks");
}

// The game's feedback screen. Ideas and feedback carry only the version,
// course and hole; bugs carry the rest, and the log if the player ticked it.
function game(p, c) {
  var cat = clean(p.category, 12).toLowerCase();
  var text = clean(p.description, MAX.description);
  var sender = clean(p.install, 16).toLowerCase();
  if (GAME_CATEGORIES.indexOf(cat) < 0) return reply(false, "bad category");
  if (!/^\d{1,2}\.\d{3}\.\d{3}$/.test(c.version)) return reply(false, "bad version");
  if (!/^[a-f0-9]{8,16}$/.test(sender)) return reply(false, "bad sender");
  if (text.length < 10) return reply(false, "too short");
  if (junk(text) || junk(clean(p.discord, MAX.discord))) return reply(false, "junk");
  // A retry of one that did arrive (its answer got lost): already in, say so.
  var post = clean(p.post, 16).toLowerCase();
  var seen = /^[a-f0-9]{8,16}$/.test(post) ? "game_post_" + post : "";
  var cache = CacheService.getScriptCache();
  if (seen && cache.get(seen)) return reply(true, "thanks");
  if (!senderOk(sender)) return reply(false, "slow down");
  var bug = BUG_CATEGORIES.indexOf(cat) >= 0;
  var often = clean(p.often, 12).toLowerCase();
  if (!bug || OFTEN.indexOf(often) < 0) often = "";
  var fun = cat === "feedback" ? clean(p.fun, 1) : "";
  var vote = cat === "feedback" ? clean(p.hole_vote, 10).toLowerCase() : "";
  if (VOTES.indexOf(vote) < 0) vote = "";
  var f = function (v) { return bug ? clean(v, MAX.fact) : ""; };
  var tab = clean(p.test, 1) === "1" ? GAME_TEST : GAME;
  sheet(tab, GAME_COLS).appendRow([new Date(), c.version, cat, text,
    c.name, clean(p.discord, MAX.discord), often, /^[1-5]$/.test(fun) ? Number(fun) : "", vote,
    clean(p.course, MAX.fact), clean(p.hole, MAX.fact), f(p.throw_n), f(p.disc), f(p.mode), f(p.input),
    f(p.device), f(p.gpu), f(p.screen), f(p.fps), clean(p.build, 20),
    clean(p.crash, 1) === "1" ? "yes" : "", sender,
    bug ? clean(p.log_start, MAX.logStart) : "", bug ? clean(p.log_end, MAX.logEnd) : "", "New"].map(safe));
  if (seen) cache.put(seen, "1", 3600);
  return reply(true, "thanks");
}

// One game install may post GAME_PER_SENDER times in 10 minutes (the id is a
// random number the game made up for this, not an account).
function senderOk(id) {
  var cache = CacheService.getScriptCache();
  var key = "game_" + id;
  var n = Number(cache.get(key) || 0);
  if (n >= GAME_PER_SENDER) return false;
  cache.put(key, String(n + 1), 600);
  return true;
}

// --- helpers ---------------------------------------------------------------

function clean(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

// A cell starting with = + - @ would run as a formula: make it plain text.
function safe(v) {
  return (typeof v === "string" && /^[=+\-@]/.test(v)) ? "'" + v : v;
}

function junk(s) {
  if (!s) return false;
  var links = (s.match(/https?:\/\/|www\./gi) || []).length;
  if (links > 1) return true;
  if (/(.)\1{14,}/.test(s)) return true; // the same character 15+ times
  return /<\s*(script|a|iframe)\b/i.test(s);
}

function rateOk() {
  var cache = CacheService.getScriptCache();
  var n = Number(cache.get("posts") || 0);
  if (n >= PER_MINUTE) return false;
  cache.put("posts", String(n + 1), 60);
  return true;
}

function sheet(name, cols) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(cols);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, cols.length).setFontWeight("bold");
  }
  return sh;
}

function reply(ok, msg) {
  return ContentService.createTextOutput(JSON.stringify({ ok: ok, msg: msg }))
    .setMimeType(ContentService.MimeType.JSON);
}
