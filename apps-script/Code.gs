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
 * Nothing is ever read back out through this script.
 */

var REVIEWS = "Site reviews";
var REQUESTS = "Site requests";
var REVIEW_COLS = ["Received", "Game version", "Name", "Type", "Id", "Item", "Vote", "Why", "Page"];
var REQUEST_COLS = ["Received", "Game version", "Name", "Request type", "Title", "Details", "Page", "Status (Never fills in)"];

var ITEM_TYPES = ["disc", "course", "hole"];
var VOTES = ["like", "dislike"];
var REQUEST_TYPES = ["feature", "disc", "hole type", "course", "other"];
var MAX = { name: 40, why: 1000, title: 120, details: 2000, id: 60, item: 80, version: 20, page: 80 };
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
