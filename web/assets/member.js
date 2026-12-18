// 會員登入與雲端個人資料同步（白名單後台 /api/member/*）
//
// - 會員用專屬密碼登入；密碼記在這台裝置（ts-member）。
// - 個人資料（ts- 開頭的 localStorage，除了主題、側欄這類顯示偏好）以雲端為準：
//   開站時先從雲端拿回來寫進 localStorage，app.js 才開始讀；之後的修改自動上傳。
// - 斷訂（後台回 expired）或密碼失效：清掉這台裝置上的個人資料、回到登入畫面。
// - 目前只在本機開發（localhost）啟用；GitHub Pages 上的公開網站不受影響。
//   搬到 Cloudflare 後，在 app.js 之前設定 window.TB_MEMBER_CONFIG = { api: "<白名單後台網址>" } 就會啟用。
(function () {
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const CFG = window.TB_MEMBER_CONFIG || (local ? { api: "http://localhost:8787" } : null);
  if (!CFG) return;

  const CODE_KEY = "ts-member";
  // 只留在這台裝置的顯示偏好；其他 ts- 開頭的都是個人資料，跟著帳號走
  const LOCAL_ONLY = new Set(["ts-theme", "ts-sidebar", "ts-pins-compact", CODE_KEY]);
  const isSync = (k) => typeof k === "string" && k.startsWith("ts-") && !LOCAL_ONLY.has(k);
  const S = Storage.prototype, raw = { get: S.getItem, set: S.setItem, del: S.removeItem };
  const ls = window.localStorage;
  const getCode = () => raw.get.call(ls, CODE_KEY);
  // 有些內嵌瀏覽器不支援 alert／confirm：不支援時用預設答案，不讓流程卡住
  const ask = (msg, dflt) => { try { return confirm(msg); } catch { return dflt; } };
  const say = (msg) => { try { alert(msg); } catch { /* 不支援就略過 */ } };
  const syncKeys = () => Object.keys(ls).filter(isSync);

  async function call(path, opt = {}, code = getCode()) {
    const r = await fetch(CFG.api + "/api/member" + path, {
      ...opt, headers: { authorization: "Bearer " + code, "content-type": "application/json", ...(opt.headers || {}) },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.message || "HTTP " + r.status); e.status = r.status; e.code = j.error; throw e; }
    return j;
  }

  // ---------- 登入畫面 ----------
  function gate(msg) {
    return new Promise((resolve) => {
      const el = document.createElement("div");
      el.className = "mb-gate";
      el.innerHTML = `<form class="mb-card" autocomplete="off">
          <div class="mb-brand"><b>TideBot</b> 潮汐機器人</div>
          <h1>會員登入</h1>
          <p class="mb-sub">請輸入你的會員專屬密碼（12 碼英文與數字）。密碼由服務人員提供，訂閱期間有效。</p>
          <input name="code" type="password" inputmode="text" autocapitalize="off" spellcheck="false" maxlength="40" placeholder="會員專屬密碼" required>
          <label class="mb-show"><input type="checkbox"> 顯示密碼</label>
          <button type="submit">登入</button>
          <p class="mb-msg" role="alert"></p>
        </form>`;
      document.body.appendChild(el);
      document.documentElement.classList.add("mb-locked");
      const form = el.querySelector("form"), input = form.code, msgEl = el.querySelector(".mb-msg");
      msgEl.textContent = msg || "";
      el.querySelector(".mb-show input").addEventListener("change", (e) => { input.type = e.target.checked ? "text" : "password"; });
      input.focus();
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const code = input.value.replace(/\s+/g, "");
        form.querySelector("button").disabled = true;
        msgEl.textContent = "";
        try {
          const login = await call("/login", { method: "POST" }, code);
          raw.set.call(ls, CODE_KEY, code);
          el.remove();
          document.documentElement.classList.remove("mb-locked");
          resolve(login);
        } catch (err) {
          msgEl.textContent = err.code === "expired" ? "這組密碼的訂閱已經結束。重新訂閱後，請向服務人員索取新密碼。"
            : err.code === "invalid_code" ? "密碼不對，請再確認一次（大小寫有差別）。"
            : err.status === 429 ? "嘗試太多次了，請一分鐘後再試。"
            : "連不上會員系統，請稍後再試。";
        } finally { form.querySelector("button").disabled = false; }
      });
    });
  }

  function note(html, ms = 5000) {
    const n = document.createElement("div");
    n.className = "mb-note"; n.innerHTML = html;
    document.body.appendChild(n);
    setTimeout(() => n.remove(), ms);
  }

  // 斷訂或密碼失效：這台裝置上的個人資料也一起清掉
  function wipeLocal() { syncKeys().forEach((k) => raw.del.call(ls, k)); raw.del.call(ls, CODE_KEY); }

  // ---------- 從雲端拿回資料 ----------
  async function pull(firstLogin) {
    const { data } = await call("/data");
    const cloudKeys = Object.keys(data);
    const localKeys = syncKeys();
    if (!cloudKeys.length && localKeys.length && firstLogin) {
      // 第一次登入、雲端還是空的，這台裝置上已經有資料：問要不要帶進帳號
      if (ask("這台裝置上已經有你之前的資料（持股、自選股、版面…）。\n要把它們存到你的會員帳號嗎？\n\n按「取消」會清空這台裝置上的資料，從空白開始。", true)) {
        const set = {};
        for (const k of localKeys) { try { set[k] = JSON.parse(raw.get.call(ls, k)); } catch { set[k] = raw.get.call(ls, k); } }
        await call("/data", { method: "PUT", body: JSON.stringify({ set }) });
        return;
      }
    }
    // 以雲端為準：雲端有的寫進來，雲端沒有的清掉
    for (const k of localKeys) if (!(k in data)) raw.del.call(ls, k);
    for (const k of cloudKeys) raw.set.call(ls, k, typeof data[k] === "string" ? data[k] : JSON.stringify(data[k]));
  }

  // ---------- 修改自動上傳 ----------
  const dirty = new Map(); // key → 值（null＝刪除）
  let timer = null;
  function queue(k, v) {
    dirty.set(k, v);
    clearTimeout(timer);
    timer = setTimeout(flush, 1500);
  }
  async function flush(keepalive = false) {
    clearTimeout(timer); timer = null;
    if (!dirty.size || !getCode()) return;
    const set = {}, del = [];
    for (const [k, v] of dirty) {
      if (v === null) del.push(k);
      else { try { set[k] = JSON.parse(v); } catch { set[k] = v; } }
    }
    const batch = new Map(dirty); dirty.clear();
    try {
      await call("/data", { method: "PUT", body: JSON.stringify({ set, del }), keepalive });
    } catch (err) {
      if (err.status === 401) return expired(err);
      if (err.status === 413) { note("雲端空間已滿（每位會員 1 MB），最近的修改只存在這台裝置。"); return; }
      for (const [k, v] of batch) if (!dirty.has(k)) dirty.set(k, v); // 網路問題：下次再送
      timer = setTimeout(flush, 30000);
    }
  }
  function hook() {
    S.setItem = function (k, v) { raw.set.call(this, k, v); if (this === ls && isSync(k)) queue(k, String(v)); };
    S.removeItem = function (k) { raw.del.call(this, k); if (this === ls && isSync(k)) queue(k, null); };
    addEventListener("pagehide", () => flush(true));
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(true); });
  }

  function expired(err) {
    wipeLocal();
    say(err.code === "expired" ? "你的訂閱已經結束，這台裝置上的個人資料已清除。" : "這組密碼已經失效（可能是訂閱已結束，或密碼已更換），請重新登入。");
    location.reload();
  }

  // 開著網站時，每 30 分鐘確認一次會員資格（斷訂當天也會及時登出）
  function watch() {
    setInterval(() => call("/login", { method: "POST" }).catch((e) => { if (e.status === 401) expired(e); }), 30 * 60000);
  }

  // ---------- 登出（側欄下方） ----------
  function logoutUi(exp) {
    const foot = document.querySelector(".sidebar-foot");
    if (!foot) return;
    const box = document.createElement("div");
    box.className = "mb-foot";
    box.innerHTML = `<span title="訂閱到 ${exp || ""}">會員 · 到 ${exp ? exp.slice(5).replace("-", "/") : "—"}</span><button type="button">登出</button>`;
    box.querySelector("button").addEventListener("click", async () => {
      if (!ask("登出這台裝置？\n你的資料都存在會員帳號裡，下次用同一組密碼登入就會回來。", true)) return;
      await flush();
      wipeLocal();
      location.reload();
    });
    foot.appendChild(box);
  }

  async function start() {
    let first = false, login;
    if (!getCode()) { login = await gate(); first = true; }
    else {
      try { login = await call("/login", { method: "POST" }); }
      catch (err) {
        if (err.status === 401) { wipeLocal(); login = await gate(err.code === "expired" ? "你的訂閱已經結束，這台裝置上的個人資料已清除。重新訂閱後請向服務人員索取新密碼。" : "這組密碼已經失效（可能是訂閱已結束，或密碼已更換），這台裝置上的個人資料已清除。重新訂閱或拿到新密碼後再登入。"); first = true; }
        else { note("暫時連不上會員系統，先用這台裝置上的資料；連線恢復後會自動同步。"); hook(); return; }
      }
    }
    try { await pull(first); }
    catch (err) {
      if (err.status === 401) { wipeLocal(); location.reload(); return new Promise(() => {}); }
      note("暫時拿不到雲端資料，先用這台裝置上的資料。");
    }
    hook(); watch();
    addEventListener("DOMContentLoaded", () => logoutUi(login?.expires_at));
    if (document.readyState !== "loading") logoutUi(login?.expires_at);
  }

  // app.js 開頭會等這個完成才開始讀 localStorage
  window.tbMemberReady = start();
})();
