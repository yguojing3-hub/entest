/* =========================================================
   教师端：登录 / 成绩统计 / 明细 / 导出 / 考试控制
   ========================================================= */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var TOKEN_KEY = "cet_admin_token";
  var isFile = location.protocol === "file:";

  var token = sessionStorage.getItem(TOKEN_KEY) || "";
  var refreshTimer = null;
  var online = false;

  var state = {
    results: [],
    open: true,
    bank: 0,
    urls: [],
    adapters: [],
    shareIndex: 0,
    sortKey: "score",
    sortDir: -1,
    query: ""
  };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toast(msg, kind) {
    var el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = msg;
    $("toasts").appendChild(el);
    setTimeout(function () {
      el.style.transition = "opacity .25s ease";
      el.style.opacity = "0";
      setTimeout(function () { el.remove(); }, 260);
    }, 2600);
  }

  function api(path, body) {
    var opt = { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" } };
    if (token) opt.headers["Authorization"] = "Bearer " + token;
    if (body) opt.body = JSON.stringify(body);
    return fetch(path, opt).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (res.ok) return json;
        var e = new Error(json.error || "请求失败");
        e.status = res.status;
        throw e;
      });
    });
  }

  function fmtDur(sec) {
    sec = Math.round(sec || 0);
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + "′" + (s < 10 ? "0" : "") + s + "″";
  }

  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    var p = function (n) { return n < 10 ? "0" + n : "" + n; };
    return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  /* ---------------- 服务器连接提示 ---------------- */
  function showConnectHint() {
    var hint = $("login-hint");
    hint.classList.remove("hidden");
    hint.innerHTML = isFile
      ? "你是<b>直接双击</b>打开的这个页面，这样连不上服务器。<br>" +
        "请先双击文件夹里的 <b>启动考试系统.bat</b>，再在浏览器地址栏打开 <b>http://localhost:8080/admin</b>。"
      : "没有连接到考试服务器。<br>请确认已双击 <b>启动考试系统.bat</b>，并保持那个黑色命令行窗口不要关闭，然后刷新本页。";
  }

  function hideConnectHint() {
    $("login-hint").classList.add("hidden");
  }

  /* ---------------- 登录 ---------------- */
  function showLogin() {
    $("view-login").classList.remove("hidden");
    $("view-dash").classList.add("hidden");
    $("btn-logout").classList.add("hidden");
    $("status-pill").classList.add("hidden");
    stopRefresh();
  }

  function showDash() {
    $("view-login").classList.add("hidden");
    $("view-dash").classList.remove("hidden");
    $("btn-logout").classList.remove("hidden");
  }

  function doLogin(pass) {
    var btn = $("btn-login");
    btn.disabled = true;
    btn.textContent = "登录中…";

    api("api/admin/login", { password: pass })
      .then(function (j) {
        hideConnectHint();
        online = true;
        token = j.token;
        sessionStorage.setItem(TOKEN_KEY, token);
        showDash();
        return load();
      })
      .catch(function (e) {
        if (e.status === 401) toast("密码不正确", "err");
        else if (e.status === 429) toast(e.message, "err");
        else {
          online = false;
          showConnectHint();
          toast("连不上考试服务器", "err");
        }
      })
      .then(function () {
        btn.disabled = false;
        btn.textContent = "进入后台";
      });
  }

  /* ---------------- 数据 ---------------- */
  function load() {
    return api("api/admin/results")
      .then(function (j) {
        online = true;
        hideConnectHint();
        state.results = j.results || [];
        state.open = j.open !== false;
        state.bank = j.bank || 0;
        state.urls = j.urls || [];
        state.adapters = j.adapters || [];
        $("banner").classList.add("hidden");
        renderAll();
        startRefresh();
      })
      .catch(function (e) {
        if (e.status === 401) {
          sessionStorage.removeItem(TOKEN_KEY);
          token = "";
          showLogin();
          showConnectHint();
          toast("登录已过期，请重新登录", "err");
          return;
        }
        online = false;
        $("banner").classList.remove("hidden");
        $("banner").textContent = "与服务器断开连接，显示的可能是旧数据。请确认 启动考试系统.bat 仍在运行。";
        renderAll();
      });
  }

  function startRefresh() {
    stopRefresh();
    refreshTimer = setInterval(function () {
      if (document.hidden) return;
      if (!$("modal-detail").classList.contains("hidden")) return;
      if (!$("modal-confirm").classList.contains("hidden")) return;
      api("api/admin/results").then(function (j) {
        state.results = j.results || [];
        state.open = j.open !== false;
        state.urls = j.urls || [];
        state.adapters = j.adapters || [];
        renderAll();
      }).catch(function () {});
    }, 8000);
  }

  function stopRefresh() {
    if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
  }

  /* ---------------- 渲染 ---------------- */
  function passRate() {
    if (!state.results.length) return 0;
    var n = state.results.filter(function (r) { return r.score >= 60; }).length;
    return Math.round((n / state.results.length) * 100);
  }

  function renderShare() {
    var box = $("share-box");
    var list = state.adapters || [];
    if (!list.length) {
      if (state.urls && state.urls.length) {
        list = state.urls.map(function (u) { return { name: "", url: u }; });
      }
    }
    if (!list.length) { box.classList.add("hidden"); return; }

    box.classList.remove("hidden");
    var idx = Math.min(state.shareIndex || 0, list.length - 1);
    var cur = list[idx];
    $("share-url").textContent = cur.url;
    $("share-iface").textContent = cur.name ? "（" + cur.name + "）" : "";

    var alt = list.filter(function (_, i) { return i !== idx; }).slice(0, 3);
    var altBox = $("share-alt");
    if (alt.length) {
      altBox.classList.remove("hidden");
      altBox.innerHTML = "学生打不开就换一个试试：" + alt.map(function (a) {
        return '<a data-url="' + esc(a.url) + '">' + esc(a.url) + (a.name ? "（" + esc(a.name) + "）" : "") + "</a>";
      }).join(" · ");
      altBox.querySelectorAll("a[data-url]").forEach(function (a) {
        a.addEventListener("click", function () {
          for (var i = 0; i < list.length; i++) {
            if (list[i].url === a.getAttribute("data-url")) { state.shareIndex = i; break; }
          }
          renderShare();
        });
      });
    } else {
      altBox.classList.add("hidden");
    }
  }

  function renderKPI() {
    var list = state.results;
    var n = list.length;
    var avgScore = n ? list.reduce(function (s, r) { return s + r.score; }, 0) / n : 0;
    var avgAcc = n ? list.reduce(function (s, r) { return s + r.accuracy; }, 0) / n : 0;
    var max = n ? Math.max.apply(null, list.map(function (r) { return r.score; })) : 0;
    var min = n ? Math.min.apply(null, list.map(function (r) { return r.score; })) : 0;

    $("kpi-count").innerHTML = n + "<small>人</small>";
    $("kpi-count-d").textContent = state.open ? "考试进行中" : "考试已结束";
    $("kpi-avg").innerHTML = avgScore.toFixed(1) + "<small>分</small>";
    $("kpi-acc").innerHTML = (avgAcc * 100).toFixed(1) + "<small>%</small>";
    $("kpi-pass").innerHTML = passRate() + "<small>%</small>";
    $("kpi-pass-d").textContent = n
      ? "最高分 " + max.toFixed(1) + " 分  ·  最低分 " + min.toFixed(1) + " 分"
      : "暂无数据";

    $("dash-sub").textContent =
      "词库 " + (state.bank || "—") + " 词 · 每人随机 200 题 · 满分 100 分 · 共 " + n + " 人交卷";

    $("btn-session").textContent = state.open ? "结束本场考试" : "重新开放考试";
    $("btn-session").className = "btn btn-sm" + (state.open ? "" : " btn-primary");

    $("status-pill").classList.remove("hidden");
    $("status-text").textContent = online
      ? (state.open ? "已连接 · 考试进行中" : "已连接 · 考试已结束")
      : "连接中断";
  }

  function sortedByScore() {
    return state.results.slice().sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
      return a.durationSec - b.durationSec;
    });
  }

  function renderTable() {
    var q = state.query.trim().toLowerCase();
    var list = state.results.filter(function (r) {
      if (!q) return true;
      return (r.name || "").toLowerCase().indexOf(q) !== -1;
    });

    var rankMap = {};
    sortedByScore().forEach(function (r, i) { rankMap[r.id] = i + 1; });

    list.sort(function (a, b) {
      var k = state.sortKey, d = state.sortDir;
      var va = a[k], vb = b[k];
      if (k === "submittedAt") { va = new Date(va).getTime(); vb = new Date(vb).getTime(); }
      if (va < vb) return -1 * d;
      if (va > vb) return 1 * d;
      return 0;
    });

    var tbody = $("tbody");
    tbody.innerHTML = "";

    if (!list.length) {
      $("empty").classList.remove("hidden");
      $("table-hint").textContent = "共 " + state.results.length + " 条记录";
      return;
    }
    $("empty").classList.add("hidden");

    var frag = document.createDocumentFragment();
    list.forEach(function (r) {
      var rank = rankMap[r.id] || 0;
      var tr = document.createElement("tr");
      var rankCls = rank === 1 ? " top1" : rank === 2 ? " top2" : rank === 3 ? " top3" : "";
      var accPct = (r.accuracy * 100).toFixed(1);
      var flags = [];
      if (r.timeout) flags.push('<span class="tag tag-warn">超时交卷</span>');
      if (r.switches >= 3) flags.push('<span class="tag tag-danger">切屏 ' + r.switches + " 次</span>");

      tr.innerHTML =
        '<td><span class="rank' + rankCls + '">' + rank + "</span></td>" +
        '<td><div class="who"><b>' + esc(r.name) + "</b>" +
          (flags.length ? "<span>" + flags.join(" ") + "</span>" : "") + "</div></td>" +
        '<td class="score-cell">' + r.score.toFixed(1) + ' <small>分</small></td>' +
        '<td><div style="display:flex;align-items:center;gap:8px">' +
          '<div class="bar"><i style="width:' + Math.min(100, accPct) + '%"></i></div>' +
          '<span style="font-size:12.5px;color:var(--muted);font-variant-numeric:tabular-nums">' + accPct + "%</span>" +
        "</div></td>" +
        "<td>" + fmtDur(r.durationSec) + "</td>" +
        "<td>" + (r.switches || 0) + "</td>" +
        "<td>" + fmtTime(r.submittedAt) + "</td>" +
        '<td><button class="btn btn-xs btn-ghost" data-act="detail" data-id="' + esc(r.id) + '">详情</button>' +
        '<button class="btn btn-xs btn-ghost" data-act="del" data-id="' + esc(r.id) + '">删除</button></td>';

      frag.appendChild(tr);
    });
    tbody.appendChild(frag);

    $("table-hint").textContent =
      "共 " + state.results.length + " 条记录" + (q ? "，筛选出 " + list.length + " 条" : "");

    tbody.querySelectorAll("button[data-act]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-id");
        if (b.getAttribute("data-act") === "detail") openDetail(id);
        else confirmDelete(id);
      });
    });
  }

  function renderDist() {
    var bins = [
      { label: "0–59", min: 0, max: 59.999 },
      { label: "60–69", min: 60, max: 69.999 },
      { label: "70–79", min: 70, max: 79.999 },
      { label: "80–89", min: 80, max: 89.999 },
      { label: "90–100", min: 90, max: 100.1 }
    ];
    var maxCount = 1;
    var counts = bins.map(function (b) {
      var c = state.results.filter(function (r) { return r.score >= b.min && r.score <= b.max; }).length;
      if (c > maxCount) maxCount = c;
      return c;
    });

    $("dist-rows").innerHTML = bins.map(function (b, i) {
      var pct = Math.round((counts[i] / maxCount) * 100);
      return '<div class="dist-row"><span>' + b.label + "</span>" +
        '<div class="dist-track"><i style="width:' + pct + '%"></i></div>' +
        "<b>" + counts[i] + " 人</b></div>";
    }).join("");
  }

  function renderAll() {
    renderShare();
    renderKPI();
    renderTable();
    renderDist();
  }

  /* ---------------- 详情 ---------------- */
  function openDetail(id) {
    var r = state.results.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    $("detail-title").textContent = r.name;
    $("detail-sub").innerHTML =
      "得分 <b>" + r.score.toFixed(1) + "</b> 分 · 答对 " + r.correct + " / " + r.total +
      " · 正确率 " + (r.accuracy * 100).toFixed(1) + "% · 用时 " + fmtDur(r.durationSec) +
      " · 交卷 " + fmtTime(r.submittedAt);

    var items = (r.items || []).filter(function (it) { return !it.ok; });
    var box = $("detail-list");
    if (!items.length) {
      box.innerHTML = '<div class="empty" style="padding:24px">全部答对，太厉害了 🎉</div>';
    } else {
      box.innerHTML = items.map(function (it) {
        return '<div class="detail-item"><div><div class="dw">' + esc(it.w) + "</div>" +
          '<div class="dm">你的选择：<span class="wrong-choice">' + esc(it.c || "未作答") + "</span></div></div>" +
          '<div class="dm" style="text-align:right;max-width:240px">正确：' + esc(it.a) + "</div></div>";
      }).join("");
    }
    $("modal-detail").classList.remove("hidden");
  }

  /* ---------------- 确认框 ---------------- */
  var confirmHandler = null;
  function askConfirm(title, msg, okText, fn) {
    $("confirm-title").textContent = title;
    $("confirm-msg").textContent = msg;
    $("confirm-ok").textContent = okText || "确认";
    confirmHandler = fn;
    $("modal-confirm").classList.remove("hidden");
  }

  function confirmDelete(id) {
    var r = state.results.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    askConfirm("删除这条成绩？", "将删除 " + r.name + " 的成绩记录，删除后不可恢复。", "删除", function () {
      api("api/admin/delete", { id: id }).then(function () {
        state.results = state.results.filter(function (x) { return x.id !== id; });
        renderAll();
        toast("已删除", "ok");
      }).catch(function (e) { toast(e.message, "err"); });
    });
  }

  /* ---------------- 导出 ---------------- */
  function exportCSV() {
    if (!state.results.length) { toast("没有可导出的数据", "err"); return; }
    var rank = {};
    sortedByScore().forEach(function (r, i) { rank[r.id] = i + 1; });

    var rows = [["排名", "姓名", "得分", "正确率", "答对题数", "总题数", "用时(秒)", "切屏次数", "交卷时间"]];
    state.results.slice().sort(function (a, b) { return rank[a.id] - rank[b.id]; }).forEach(function (r) {
      rows.push([
        rank[r.id], r.name, r.score.toFixed(1), (r.accuracy * 100).toFixed(1) + "%",
        r.correct, r.total, r.durationSec, r.switches || 0, fmtTime(r.submittedAt)
      ]);
    });

    var csv = rows.map(function (row) {
      return row.map(function (c) {
        var s = String(c == null ? "" : c);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(",");
    }).join("\r\n");

    var blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "四六级词汇测试成绩_" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    toast("已导出 CSV，可用 Excel 打开", "ok");
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    $("login-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var p = $("in-pass").value;
      if (!p) { toast("请输入密码", "err"); return; }
      doLogin(p);
    });

    $("btn-logout").addEventListener("click", function () {
      sessionStorage.removeItem(TOKEN_KEY);
      token = "";
      showLogin();
      toast("已退出登录");
    });

    $("btn-refresh").addEventListener("click", function () {
      load().then(function () { toast("已刷新", "ok"); });
    });

    $("in-search").addEventListener("input", function (e) {
      state.query = e.target.value;
      renderTable();
    });

    document.querySelectorAll("th.sortable").forEach(function (th) {
      th.addEventListener("click", function () {
        var k = th.getAttribute("data-key");
        if (state.sortKey === k) state.sortDir = -state.sortDir;
        else { state.sortKey = k; state.sortDir = -1; }
        document.querySelectorAll("th.sortable").forEach(function (t) {
          t.classList.toggle("active", t === th);
          t.querySelector(".arrow").textContent = t === th ? (state.sortDir === 1 ? "↑" : "↓") : "↓";
        });
        renderTable();
      });
    });

    $("btn-csv").addEventListener("click", exportCSV);

    $("btn-open").addEventListener("click", function () {
      var url = $("share-url").textContent;
      if (url && url !== "—") window.open(url, "_blank");
    });

    $("btn-copy").addEventListener("click", function () {
      var url = $("share-url").textContent;
      if (!url || url === "—") return;
      var done = function () { toast("已复制学生地址", "ok"); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done).catch(function () { toast(url); });
      } else {
        toast(url);
      }
    });

    $("btn-clear").addEventListener("click", function () {
      if (!state.results.length) { toast("没有数据"); return; }
      askConfirm("清空全部成绩？", "将删除全部 " + state.results.length + " 条成绩记录，操作不可恢复，建议先导出 Excel 备份。", "全部清空", function () {
        api("api/admin/clear", {}).then(function () {
          state.results = [];
          renderAll();
          toast("已清空", "ok");
        }).catch(function (e) { toast(e.message, "err"); });
      });
    });

    $("btn-session").addEventListener("click", function () {
      askConfirm(
        state.open ? "结束本场考试？" : "重新开放考试？",
        state.open
          ? "结束后学生端将不能开始新的答题（已开考的学生仍可正常交卷）。"
          : "开放后学生可以继续进入答题。",
        state.open ? "结束考试" : "开放考试",
        function () {
          api("api/admin/session", { open: !state.open }).then(function (j) {
            state.open = j.open;
            renderAll();
            toast(state.open ? "已重新开放" : "本场考试已结束", "ok");
          }).catch(function (e) { toast(e.message, "err"); });
        }
      );
    });

    $("detail-close").addEventListener("click", function () { $("modal-detail").classList.add("hidden"); });
    $("modal-detail").addEventListener("click", function (e) {
      if (e.target === $("modal-detail")) $("modal-detail").classList.add("hidden");
    });

    $("confirm-cancel").addEventListener("click", function () {
      $("modal-confirm").classList.add("hidden");
      confirmHandler = null;
    });
    $("confirm-ok").addEventListener("click", function () {
      $("modal-confirm").classList.add("hidden");
      var fn = confirmHandler;
      confirmHandler = null;
      if (fn) fn();
    });
    $("modal-confirm").addEventListener("click", function (e) {
      if (e.target === $("modal-confirm")) $("modal-confirm").classList.add("hidden");
    });
  }

  function init() {
    bind();
    showLogin();

    fetch("api/status")
      .then(function (r) { return r.json(); })
      .then(function (j) {
        online = true;
        state.urls = j.urls || [];
        state.adapters = j.adapters || [];
        state.open = j.open !== false;
        hideConnectHint();
        if (token) {
          showDash();
          load().catch(function () { showLogin(); });
        }
      })
      .catch(function () {
        online = false;
        showConnectHint();
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
