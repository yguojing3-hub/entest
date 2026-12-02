/* =========================================================
   学生端逻辑：抽题 / 答题 / 计时 / 交卷
   ========================================================= */
(function () {
  "use strict";

  var TOTAL = 200;
  var DURATION_MIN = 40;
  var DURATION_SEC = DURATION_MIN * 60;
  var STORE_KEY = "cet_vocab_exam_v3";
  var LETTERS = ["A", "B", "C", "D"];

  var bank = (window.WORD_BANK || []).filter(function (x) { return x && x.w && x.m; });

  var $ = function (id) { return document.getElementById(id); };
  var state = null;
  var timer = null;
  var online = false;
  var submitting = false;

  /* ---------------- 工具 ---------------- */
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function segments(m) {
    return (m || "").split(/[；;]/).map(function (s) {
      return s.replace(/[（(][^)）]*[)）]/g, "").trim();
    }).filter(Boolean);
  }

  function overlaps(a, b) {
    if (!a || !b) return true;
    if (a === b) return true;
    var sa = segments(a), sb = segments(b);
    var i, j;
    for (i = 0; i < sa.length; i++) {
      for (j = 0; j < sb.length; j++) {
        if (sa[i] === sb[j]) return true;
        if (sa[i].length >= 2 && sb[j].length >= 2) {
          if (sa[i].indexOf(sb[j]) !== -1 || sb[j].indexOf(sa[i]) !== -1) return true;
        }
      }
    }
    return false;
  }

  function pad(n) { return n < 10 ? "0" + n : "" + n; }

  function fmtClock(sec) {
    sec = Math.max(0, Math.ceil(sec));
    return pad(Math.floor(sec / 60)) + ":" + pad(sec % 60);
  }

  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m > 0 ? m + " 分 " : "") + s + " 秒";
  }

  function fmtTime(ts) {
    var d = new Date(ts);
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }

  function showOfflineBanner(msg, kind) {
    var el = $("server-banner");
    if (!el) return;
    el.textContent = msg;
    el.className = "banner" + (kind === "err" ? " banner-err" : " banner-warn");
    el.classList.remove("hidden");
  }

  function toast(msg, kind) {    var box = $("toasts");
    var el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () {
      el.style.transition = "opacity .25s ease, transform .25s ease";
      el.style.opacity = "0";
      el.style.transform = "translateY(-6px)";
      setTimeout(function () { el.remove(); }, 260);
    }, 2600);
  }

  function save() {
    if (!state) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  function loadSaved() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || !Array.isArray(s.questions) || !s.questions.length) return null;
      return s;
    } catch (e) { return null; }
  }

  function clearSaved() {
    try { localStorage.removeItem(STORE_KEY); } catch (e) {}
  }

  /* ---------------- 组卷 ---------------- */
  // 规则：
  // 1) 200 道题的正确答案互不相同；
  // 2) 干扰项从“全局未被占用”的释义池中取，一个释义整张卷子只用一次，
  //    因此任意选项中文释义的重复率接近 0（远低于 5% 的要求）。
  function makeQuestions() {
    var pool = shuffle(bank);
    var used = Object.create(null);
    var targets = [];

    for (var i = 0; i < pool.length && targets.length < TOTAL; i++) {
      if (used[pool[i].m]) continue;
      used[pool[i].m] = 1;
      targets.push(pool[i]);
    }

    var candidates = [];
    for (var j = 0; j < pool.length; j++) {
      if (!used[pool[j].m]) candidates.push(pool[j].m);
    }
    var cursor = 0;

    function takeDistractor(correct, chosen) {
      while (cursor < candidates.length) {
        var cand = candidates[cursor++];
        if (used[cand]) continue;
        if (overlaps(cand, correct)) continue;
        var clash = false;
        for (var k = 0; k < chosen.length; k++) {
          if (overlaps(cand, chosen[k])) { clash = true; break; }
        }
        if (clash) continue;
        used[cand] = 1;
        return cand;
      }
      return null;
    }

    return targets.map(function (target) {
      var chosen = [target.m];
      while (chosen.length < 4) {
        var d = takeDistractor(target.m, chosen);
        if (d === null) break;
        chosen.push(d);
      }

      // 极端兜底：候选池被语义过滤耗尽时按顺序补齐（仍保证同题内不重复）
      if (chosen.length < 4) {
        var extra = shuffle(bank);
        for (var e = 0; e < extra.length && chosen.length < 4; e++) {
          if (chosen.indexOf(extra[e].m) !== -1) continue;
          chosen.push(extra[e].m);
        }
      }

      var mixed = shuffle(chosen.map(function (m) { return { t: m, c: m === target.m }; }));

      return {
        w: target.w,
        p: target.p || "",
        options: mixed.map(function (o) { return o.t; }),
        answer: mixed.findIndex(function (o) { return o.c; })
      };
    });
  }

  /* ---------------- 视图切换 ---------------- */
  function showView(name) {
    $("view-start").classList.toggle("hidden", name !== "start");
    $("view-exam").classList.toggle("hidden", name !== "exam");
    $("view-done").classList.toggle("hidden", name !== "done");
    $("topbar").classList.toggle("hidden", name !== "exam");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  /* ---------------- 开始考试 ---------------- */
  function startExam(withNewPaper) {
    var name = $("in-name").value.trim();
    if (!name) { toast("请先填写姓名", "err"); $("in-name").focus(); return; }

    if (!withNewPaper) { enterExam(); return; }

    if (!online) { beginNew(name); return; }

    $("btn-start").disabled = true;
    fetch("api/check?name=" + encodeURIComponent(name))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        $("btn-start").disabled = false;
        if (j && j.submitted) {
          toast("该姓名已提交过，无需重复考试", "err");
          return;
        }
        beginNew(name);
      })
      .catch(function () {
        $("btn-start").disabled = false;
        beginNew(name);
      });
  }

  function beginNew(name) {
    state = {
      name: name,
      questions: makeQuestions(),
      answers: new Array(TOTAL).fill(null),
      flags: new Array(TOTAL).fill(false),
      cur: 0,
      startedAt: Date.now(),
      endAt: Date.now() + DURATION_SEC * 1000,
      switches: 0,
      finished: false
    };
    clearSaved();
    save();
    enterExam();
  }

  function enterExam() {
    if (!state) return;
    $("brand-who").textContent = state.name;
    renderSheet();
    showView("exam");
    renderQuestion();
    tickTimer();
    startTimer();
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(tickTimer, 250);
  }
  function stopTimer() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function tickTimer() {
    if (!state || state.finished) return;
    var left = (state.endAt - Date.now()) / 1000;
    var pill = $("pill-timer");
    pill.classList.remove("warning", "danger");

    if (left <= 0) {
      $("pill-timer").textContent = "00:00";
      doSubmit(true);
      return;
    }
    pill.innerHTML = '<span class="dot"></span>' + fmtClock(left);
    if (left <= 60) pill.classList.add("danger");
    else if (left <= 300) pill.classList.add("warning");
  }

  /* ---------------- 答题卡 ---------------- */
  function answeredCount() {
    var n = 0;
    for (var i = 0; i < state.answers.length; i++) if (state.answers[i] !== null) n++;
    return n;
  }

  function renderSheet() {
    var grid = $("sheet-grid");
    var frag = document.createDocumentFragment();
    grid.innerHTML = "";
    for (var i = 0; i < state.questions.length; i++) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "sheet-num";
      b.textContent = i + 1;
      b.dataset.i = i;
      b.addEventListener("click", (function (idx) {
        return function () { goTo(idx); };
      })(i));
      frag.appendChild(b);
    }
    grid.appendChild(frag);
    updateSheet();
  }

  function updateSheet() {
    var grid = $("sheet-grid");
    var nodes = grid.children;
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].classList.toggle("answered", state.answers[i] !== null);
      nodes[i].classList.toggle("flagged", !!state.flags[i]);
      nodes[i].classList.toggle("current", i === state.cur);
    }
    var n = answeredCount();
    $("sheet-count").textContent = n + " / " + state.questions.length;
    $("pill-progress").innerHTML = '<span class="dot"></span>已答 ' + n + " / " + state.questions.length;
    $("progress-fill").style.width = (n / state.questions.length * 100) + "%";
  }

  /* ---------------- 题目渲染 ---------------- */
  function renderQuestion() {
    var q = state.questions[state.cur];
    var chosen = state.answers[state.cur];

    $("q-num").textContent = state.cur + 1;
    $("q-word").textContent = q.w;
    $("q-phonetic").textContent = q.p ? "/" + q.p + "/" : "";

    var st = $("q-state");
    if (chosen === null) {
      st.textContent = "未作答";
      st.style.color = "var(--muted-2)";
    } else {
      st.textContent = "已选 " + LETTERS[chosen];
      st.style.color = "var(--primary)";
    }

    var wrap = $("options");
    wrap.innerHTML = "";
    q.options.forEach(function (text, idx) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option" + (chosen === idx ? " selected" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", chosen === idx ? "true" : "false");

      var key = document.createElement("span");
      key.className = "option-key";
      key.textContent = LETTERS[idx];

      var txt = document.createElement("span");
      txt.className = "option-text";
      txt.textContent = text;

      var check = document.createElement("span");
      check.className = "check";
      check.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';

      btn.appendChild(key);
      btn.appendChild(txt);
      btn.appendChild(check);
      btn.addEventListener("click", function () { select(idx); });
      wrap.appendChild(btn);
    });

    var block = $("q-block");
    block.classList.remove("q-fade");
    void block.offsetWidth;
    block.classList.add("q-fade");

    $("btn-prev").disabled = state.cur === 0;
    $("btn-next").disabled = state.cur === state.questions.length - 1;
    $("btn-flag").textContent = state.flags[state.cur] ? "取消标记" : "标记本题";
  }

  function select(idx) {
    if (!state || state.finished) return;
    state.answers[state.cur] = idx;
    save();
    renderQuestion();
    updateSheet();

    if ($("chk-auto").checked && state.cur < state.questions.length - 1) {
      var at = state.cur;
      setTimeout(function () {
        if (state && !state.finished && state.cur === at) goTo(at + 1);
      }, 130);
    }
  }

  function goTo(idx) {
    if (!state || idx < 0 || idx >= state.questions.length) return;
    state.cur = idx;
    save();
    renderQuestion();
    updateSheet();
  }

  /* ---------------- 交卷 ---------------- */
  function requestSubmit() {
    if (!state || state.finished) return;
    var n = answeredCount();
    var total = state.questions.length;
    var msg;
    if (n < total) {
      msg = "你还有 " + (total - n) + " 题未作答。交卷后不能修改答案，未作答的题目按错误计分，确认交卷吗？";
    } else {
      msg = "全部 " + total + " 题已作答，确认现在交卷吗？";
    }
    $("modal-msg").textContent = msg;
    $("modal").classList.remove("hidden");
  }

  function closeModal() { $("modal").classList.add("hidden"); }

  function collectItems() {
    return state.questions.map(function (q, i) {
      var chosen = state.answers[i];
      return {
        w: q.w,
        a: q.options[q.answer],
        c: chosen === null ? null : q.options[chosen]
      };
    });
  }

  function retryLater(isTimeout) {
    // 提交失败：保留答卷，允许学生重新交卷
    state.finished = false;
    submitting = false;
    if (isTimeout) {
      // 超时后不再自动重试，避免请求风暴；改为提示手动再交一次
      stopTimer();
      $("pill-timer").textContent = "00:00";
    } else {
      startTimer();
    }
    toast("提交失败，请检查网络后再次点击「交卷」", "err");
  }

  function doSubmit(isTimeout) {
    if (!state || state.finished) return;
    if (submitting) return;

    if (!online) {
      toast("未连接考试服务器，无法交卷，请让老师检查服务是否开启", "err");
      return;
    }

    submitting = true;
    state.finished = true;
    stopTimer();
    closeModal();

    var used = Math.round((Date.now() - state.startedAt) / 1000);
    if (isTimeout) used = DURATION_SEC;
    used = Math.min(DURATION_SEC, Math.max(1, used));

    var payload = {
      name: state.name,
      durationSec: used,
      switches: state.switches || 0,
      timeout: !!isTimeout,
      items: collectItems()
    };

    fetch("api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (res.ok) return json;
        var err = new Error(json.error || "提交失败");
        err.code = json.code || res.status;
        throw err;
      });
    }).then(function (json) {
      submitting = false;
      clearSaved();
      var r = (json && json.result) || {};
      showDone({
        score: typeof r.score === "number" ? r.score : null,
        correct: typeof r.correct === "number" ? r.correct : null,
        total: typeof r.total === "number" ? r.total : null,
        durationSec: used,
        timeout: !!isTimeout
      });
    }).catch(function (err) {
      submitting = false;
      if (err && err.code === "duplicate") {
        clearSaved();
        showDone({ duplicate: true });
        return;
      }
      retryLater(isTimeout);
      showOfflineBanner("提交失败：与考试服务器断开连接，请让老师确认服务器仍在运行，然后重新点击「交卷」。", "err");
    });
  }

  function showDone(info) {
    showView("done");

    var total = (info && info.total) || (state ? state.questions.length : TOTAL);
    var dur = (info && info.durationSec) || 0;

    $("done-time").textContent = dur ? fmtDuration(dur) : "--";
    $("done-at").textContent = fmtTime(Date.now());

    if (info && info.duplicate) {
      $("done-title").textContent = "你已提交过本场测试";
      $("done-sub").textContent = "同一姓名仅记录一次成绩，无需重复交卷";
      $("done-note").textContent = "如需确认成绩，请联系老师查看后台记录。";
      $("done-score-box").classList.add("hidden");
      $("done-stats").classList.add("hidden");
      $("done-note").classList.remove("hidden");
    } else {
      var score = info && typeof info.score === "number" ? info.score : 0;
      var correct = info && typeof info.correct === "number" ? info.correct : 0;

      $("done-title").textContent = info && info.timeout ? "时间到，已自动交卷" : "交卷成功";
      $("done-sub").textContent = "成绩已记录，老师可在后台看到全班排名";

      $("done-score").textContent = (Math.round(score * 10) / 10).toFixed(1);
      $("done-accuracy").textContent = "正确率 " + (total ? ((correct / total) * 100).toFixed(1) : "0.0") + "%";
      $("done-right").textContent = correct + " / " + total;
      $("done-score-box").classList.remove("hidden");
      $("done-stats").classList.remove("hidden");
      $("done-note").classList.remove("hidden");
      $("done-note").textContent = "成绩已上传，老师端可看到你的得分与错题明细。请勿向同学透露题目内容。";
    }

    state = state || {};
    state.finished = true;
  }

  /* ---------------- 初始化 ---------------- */
  function bind() {
    $("btn-start").addEventListener("click", function () {
      if (state) return startExam(false);
      startExam(true);
    });

    $("btn-resume").addEventListener("click", function () {
      if (Date.now() >= state.endAt) {
        doSubmit(true);
        return;
      }
      startExam(false);
    });

    $("btn-restart").addEventListener("click", function () {
      if (!confirm("放弃上次答题进度，重新抽题开始？")) return;
      clearSaved();
      state = null;
      startExam(true);
    });

    $("btn-prev").addEventListener("click", function () { goTo(state.cur - 1); });
    $("btn-next").addEventListener("click", function () { goTo(state.cur + 1); });
    $("btn-jump").addEventListener("click", function () {
      var total = state.questions.length;
      for (var k = 1; k <= total; k++) {
        var idx = (state.cur + k) % total;
        if (state.answers[idx] === null) { goTo(idx); return; }
      }
      toast("所有题目都已作答");
    });
    $("btn-flag").addEventListener("click", function () {
      state.flags[state.cur] = !state.flags[state.cur];
      save();
      renderQuestion();
      updateSheet();
    });

    $("btn-submit-top").addEventListener("click", requestSubmit);
    $("btn-submit-side").addEventListener("click", requestSubmit);
    $("modal-cancel").addEventListener("click", closeModal);
    $("modal-ok").addEventListener("click", function () { doSubmit(false); });
    $("modal").addEventListener("click", function (e) { if (e.target === $("modal")) closeModal(); });

    $("btn-back").addEventListener("click", function () {
      clearSaved();
      location.href = location.pathname;
    });

    document.addEventListener("keydown", function (e) {
      if ($("view-exam").classList.contains("hidden")) return;
      if (!$("modal").classList.contains("hidden")) return;
      if (!state || state.finished) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      var k = e.key.toUpperCase();
      if (k === "A" || k === "1") { e.preventDefault(); select(0); }
      else if (k === "B" || k === "2") { e.preventDefault(); select(1); }
      else if (k === "C" || k === "3") { e.preventDefault(); select(2); }
      else if (k === "D" || k === "4") { e.preventDefault(); select(3); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); goTo(state.cur - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); goTo(state.cur + 1); }
      else if (e.key === "Enter") { e.preventDefault(); goTo(state.cur + 1); }
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden && state && !state.finished) {
        state.switches = (state.switches || 0) + 1;
        save();
      }
    });

    window.addEventListener("beforeunload", function (e) {
      if (state && !state.finished && !$("view-exam").classList.contains("hidden")) {
        e.preventDefault();
        e.returnValue = "";
      }
    });
  }

  function init() {
    var n = bank.length;
    $("fact-bank").innerHTML = n + "<small>词</small>";
    $("rule-bank").textContent = n;

    var expiredOnLoad = false;
    var saved = loadSaved();
    if (saved && !saved.finished) {
      state = saved;
      if (Date.now() >= saved.endAt) {
        // 上次考试超时未交卷：恢复答题记录并立即自动交卷，避免成绩丢失
        expiredOnLoad = true;
      } else {
        $("in-name").value = saved.name;
        $("resume-box").classList.remove("hidden");
        $("start-actions").classList.add("hidden");
      }
    }

    bind();

    var afterStatus = function () {
      if (expiredOnLoad) {
        expiredOnLoad = false;
        doSubmit(true);
      }
    };

    fetch("api/status").then(function (r) { return r.json(); }).then(function (j) {
      online = true;
      window.__examStatus = j;
      if (j && j.open === false) {
        showOfflineBanner("老师已结束本场考试，暂未开放新的答题。", "warn");
        $("btn-start").disabled = true;
      }
      afterStatus();
    }).catch(function () {
      online = false;
      showOfflineBanner(
        "没有连接到考试服务器，暂时无法答题。请让老师先启动「启动考试系统.bat」，" +
        "然后通过老师给你的网址（如 http://192.168.1.5:8080/）进入，不要直接双击 index.html。",
        "err"
      );
      $("btn-start").disabled = true;
      afterStatus();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
