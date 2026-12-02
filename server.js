/**
 * 四六级核心词汇测试系统 · 本地服务器
 * 纯 Node.js 实现，无需安装任何依赖：node server.js
 *
 * 环境变量：
 *   PORT            端口，默认 8080
 *   ADMIN_PASSWORD  管理员密码，默认 admin123（请在正式使用前修改）
 */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "results.json");
const PORT = Number(process.env.PORT) || 8080;
const PASSWORD = process.env.ADMIN_PASSWORD || "admin123";

/* ---------- 词库（用于服务端判卷） ---------- */
let WORDS = [];
try {
  WORDS = require(path.join(ROOT, "assets", "words.js"));
} catch (e) {
  console.warn("[warn] 未能加载 assets/words.js，服务端判卷将退化为客户端结果");
}
const WORD_MAP = new Map(WORDS.map((x) => [String(x.w).toLowerCase(), x.m]));

/* ---------- 数据存储 ---------- */
let db = { open: true, updatedAt: new Date().toISOString(), results: [] };

function loadDB() {
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.results)) {
      db = {
        open: parsed.open !== false,
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        results: parsed.results,
      };
    }
  } catch (e) {
    /* 首次运行没有数据文件，忽略 */
  }
}

function saveDB() {
  db.updatedAt = new Date().toISOString();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
    fs.renameSync(tmp, DATA_FILE);
  } catch (e) {
    console.error("[error] 保存数据失败:", e.message);
  }
}

/* ---------- 基础工具 ---------- */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 4 * 1024 * 1024) {
        reject(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

function norm(s) {
  return String(s == null ? "" : s).trim().replace(/\s+/g, " ");
}

function keyOf(name) {
  return norm(name).toLowerCase();
}

/* ---------- 登录令牌 ---------- */
const tokens = new Map(); // token -> expireAt
const TTL = 12 * 60 * 60 * 1000;

function issueToken() {
  const t = crypto.randomBytes(24).toString("hex");
  tokens.set(t, Date.now() + TTL);
  return t;
}

function authed(req, body) {
  let t = "";
  const h = req.headers["authorization"] || "";
  if (h.startsWith("Bearer ")) t = h.slice(7).trim();
  if (!t && body && body.token) t = String(body.token);
  if (!t) return false;
  const exp = tokens.get(t);
  if (!exp) return false;
  if (Date.now() > exp) {
    tokens.delete(t);
    return false;
  }
  return true;
}

/* 登录失败限流：同一 IP 5 次失败后锁定 60 秒 */
const fails = new Map(); // ip -> {count, until}
function loginLocked(ip) {
  const f = fails.get(ip);
  if (!f) return false;
  if (f.until && Date.now() < f.until) return true;
  if (f.until && Date.now() >= f.until) fails.delete(ip);
  return false;
}
function noteFail(ip) {
  const f = fails.get(ip) || { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= 5) {
    f.count = 0;
    f.until = Date.now() + 60 * 1000;
  }
  fails.set(ip, f);
}

/* ---------- 判卷 ---------- */
function grade(items) {
  let correct = 0;
  const detail = [];
  for (const it of items.slice(0, 500)) {
    const w = norm(it && it.w);
    if (!w) continue;
    const truth = WORD_MAP.get(w.toLowerCase());
    if (truth === undefined) continue;
    const chosen = it.c == null ? null : String(it.c);
    const ok = chosen !== null && chosen === truth;
    if (ok) correct += 1;
    detail.push({ w: w, a: truth, c: chosen, ok: ok });
  }
  const total = detail.length;
  const accuracy = total ? correct / total : 0;
  const score = total ? Math.round(accuracy * 1000) / 10 : 0;
  return { correct, total, accuracy, score, detail };
}

/* ---------- 路由 ---------- */
async function handleApi(req, res, pathname, body) {
  const ip = req.socket.remoteAddress || "unknown";

  if (pathname === "/api/status" && req.method === "GET") {
    return sendJSON(res, 200, {
      ok: true,
      open: db.open,
      submitted: db.results.length,
      bank: WORDS.length,
      updatedAt: db.updatedAt,
      urls: clientUrls(),
      adapters: lanAdapters().map((a) => ({ name: a.name, url: "http://" + a.address + ":" + PORT + "/" })),
    });
  }

  if (pathname === "/api/check" && req.method === "GET") {
    const u = new URL(req.url, "http://localhost");
    const name = norm(u.searchParams.get("name"));
    const submitted = !!name && db.results.some((r) => keyOf(r.name) === keyOf(name));
    return sendJSON(res, 200, { ok: true, submitted: submitted });
  }

  if (pathname === "/api/submit" && req.method === "POST") {
    const name = norm(body.name);
    if (!name) return sendJSON(res, 400, { error: "姓名不能为空" });
    if (name.length > 40) return sendJSON(res, 400, { error: "姓名过长" });
    if (!Array.isArray(body.items) || body.items.length === 0)
      return sendJSON(res, 400, { error: "答题数据为空" });

    const k = keyOf(name);
    if (db.results.some((r) => keyOf(r.name) === k))
      return sendJSON(res, 409, { error: "该姓名已提交过成绩", code: "duplicate" });

    const g = grade(body.items);
    if (!g.total) return sendJSON(res, 400, { error: "答题数据无法识别，请联系老师" });

    const record = {
      id: crypto.randomBytes(8).toString("hex"),
      name: name,
      correct: g.correct,
      total: g.total,
      accuracy: Math.round(g.accuracy * 10000) / 10000,
      score: g.score,
      durationSec: Math.max(0, Math.min(60 * 60 * 5, Number(body.durationSec) || 0)),
      switches: Math.max(0, Number(body.switches) || 0),
      timeout: !!body.timeout,
      submittedAt: new Date().toISOString(),
      ip: ip,
      items: g.detail,
    };
    db.results.push(record);
    saveDB();
    console.log(
      `[submit] ${record.name}  ${record.correct}/${record.total}  ${record.score} 分`
    );
    return sendJSON(res, 200, {
      ok: true,
      result: { id: record.id, score: record.score, correct: record.correct, total: record.total },
    });
  }

  if (pathname === "/api/admin/login" && req.method === "POST") {
    if (loginLocked(ip)) return sendJSON(res, 429, { error: "尝试次数过多，请 1 分钟后再试" });
    const pass = String(body.password || "");
    const a = Buffer.from(pass);
    const b = Buffer.from(PASSWORD);
    const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!ok) {
      noteFail(ip);
      return sendJSON(res, 401, { error: "密码不正确" });
    }
    fails.delete(ip);
    return sendJSON(res, 200, { ok: true, token: issueToken() });
  }

  if (pathname === "/api/admin/results" && req.method === "GET") {
    if (!authed(req, null)) return sendJSON(res, 401, { error: "登录已过期，请重新登录" });
    return sendJSON(res, 200, {
      ok: true,
      open: db.open,
      updatedAt: db.updatedAt,
      bank: WORDS.length,
      urls: clientUrls(),
      adapters: lanAdapters().map((a) => ({ name: a.name, url: "http://" + a.address + ":" + PORT + "/" })),
      results: db.results,
    });
  }

  if (pathname === "/api/admin/session" && req.method === "POST") {
    if (!authed(req, body)) return sendJSON(res, 401, { error: "登录已过期" });
    db.open = !!body.open;
    saveDB();
    return sendJSON(res, 200, { ok: true, open: db.open });
  }

  if (pathname === "/api/admin/delete" && req.method === "POST") {
    if (!authed(req, body)) return sendJSON(res, 401, { error: "登录已过期" });
    const before = db.results.length;
    db.results = db.results.filter((r) => r.id !== body.id);
    saveDB();
    return sendJSON(res, 200, { ok: true, removed: before - db.results.length });
  }

  if (pathname === "/api/admin/clear" && req.method === "POST") {
    if (!authed(req, body)) return sendJSON(res, 401, { error: "登录已过期" });
    db.results = [];
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  if (pathname === "/api/admin/import" && req.method === "POST") {
    if (!authed(req, body)) return sendJSON(res, 401, { error: "登录已过期" });
    return sendJSON(res, 410, { error: "已取消文件导入，请让学生直接通过服务器交卷" });
  }

  return sendJSON(res, 404, { error: "接口不存在" });
}

/* ---------- 静态文件 ---------- */
function serveStatic(req, res, pathname) {
  if (pathname === "/favicon.ico") {
    res.writeHead(204).end();
    return;
  }
  let rel = decodeURIComponent(pathname);
  if (rel === "/" ) rel = "/index.html";
  if (rel === "/admin") rel = "/admin.html";

  const filePath = path.join(ROOT, path.normalize(rel).replace(/^([/\\])+/, ""));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404 Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
      "Content-Length": st.size,
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const pathname = url.pathname;

  if (pathname.startsWith("/api/")) {
    readBody(req)
      .then((body) => handleApi(req, res, pathname, body))
      .catch((e) => sendJSON(res, 400, { error: e.message || "请求无效" }));
    return;
  }
  serveStatic(req, res, pathname);
});

function lanAdapters() {
  const nets = os.networkInterfaces();
  const bad = /vmware|virtualbox|vbox|hyper-?v|vethernet|docker|wsl|loopback|bluetooth|tailscale|zerotier|npcap|tap|tun|vpn|代理/i;
  const good = /wi-?fi|wlan|wireless|无线|以太网|ethernet|本地连接|lan/i;

  const list = [];
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family !== "IPv4" || n.internal) continue;
      let score = 0;
      if (good.test(name)) score += 4;
      if (bad.test(name)) score -= 6;
      if (/^192\.168\./.test(n.address)) score += 3;
      else if (/^10\./.test(n.address)) score += 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(n.address)) score += 1;
      if (/^169\.254\./.test(n.address)) score -= 8;
      list.push({ name, address: n.address, score });
    }
  }
  list.sort((a, b) => b.score - a.score);
  return list;
}

function clientUrls() {
  const list = lanAdapters();
  const urls = list.map((x) => "http://" + x.address + ":" + PORT + "/");
  if (!urls.length) urls.push("http://localhost:" + PORT + "/");
  return urls;
}

function writeEntryFile() {
  const list = lanAdapters();
  const lines = [];
  lines.push("四六级核心词汇测试系统 · 学生入口");
  lines.push("=====================================");
  lines.push("");
  lines.push("把这个地址发给学生（学生手机连同一个 Wi-Fi 打开）：");
  lines.push("");
  if (list.length) {
    list.forEach((x, i) => {
      lines.push((i === 0 ? "  ★ " : "    ") + "http://" + x.address + ":" + PORT + "/    [" + x.name + "]");
    });
  } else {
    lines.push("  http://localhost:" + PORT + "/");
  }
  lines.push("");
  lines.push("教师后台（只能在这台电脑上打开）：");
  lines.push("  http://localhost:" + PORT + "/admin");
  lines.push("");
  lines.push("后台密码：" + PASSWORD + (PASSWORD === "admin123" ? "（默认，建议修改）" : ""));
  lines.push("");
  lines.push("注意：");
  lines.push("  1. 关闭运行服务器的黑色窗口 = 关闭服务器，学生将无法答题；");
  lines.push("  2. 不要把 192.168.x.x 这种示例地址发给学生，要用上面带 ★ 的真实地址；");
  lines.push("  3. 如果带 ★ 的地址学生打不开，换下面其他地址试，或检查 Windows 防火墙是否放行 Node。");
  lines.push("");
  try {
    fs.writeFileSync(path.join(ROOT, "学生入口.txt"), lines.join("\r\n"), "utf8");
  } catch (e) {
    /* 只读目录时忽略 */
  }
  return list;
}

loadDB();
server.listen(PORT, () => {
  const adapters = writeEntryFile();
  console.log("");
  console.log("  四六级核心词汇测试系统已启动");
  console.log("  ----------------------------------------");
  console.log("  教师后台：  http://localhost:" + PORT + "/admin");
  console.log("  后台密码：  " + (PASSWORD === "admin123" ? "admin123（默认，建议修改）" : "已自定义"));
  console.log("  ----------------------------------------");
  console.log("  学生答题地址（发给学生）：");
  if (adapters.length) {
    adapters.slice(0, 4).forEach((x, i) => {
      console.log("    " + (i === 0 ? "★" : " ") + " http://" + x.address + ":" + PORT + "/   [" + x.name + "]");
    });
  } else {
    console.log("    http://localhost:" + PORT + "/  （没检测到局域网地址）");
  }
  console.log("  ----------------------------------------");
  console.log("  词库数量：  " + WORDS.length + " 词");
  console.log("  数据文件：  " + DATA_FILE);
  console.log("  学生入口已写入：学生入口.txt");
  console.log("  按 Ctrl + C 停止服务");
  console.log("");
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.error("端口 " + PORT + " 已被占用，请设置其他端口，例如：set PORT=8081 && node server.js");
  } else {
    console.error(e);
  }
  process.exit(1);
});
