// Общие помощники для всех страниц.
// Подключать после config.js и store.js.

// ---------- мелочи ----------
function esc(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// "2026-12-09" -> "9 декабря 2026"
function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso;
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// ---------- всплывающие сообщения ----------
function toast(text, kind = "") {
  let t = document.getElementById("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.className = "show " + kind;
  clearTimeout(t._timer);
  if (kind !== "wait") t._timer = setTimeout(() => (t.className = ""), kind === "error" ? 5000 : 2200);
}

// Выполнить сохранение с сообщениями «Сохраняю… / Готово / ошибка»
async function saving(fn, doneText = "Сохранено 💗") {
  toast("Сохраняю…", "wait");
  try {
    await fn();
    toast(doneText);
    return true;
  } catch (e) {
    console.error(e);
    toast("😿 " + e.message, "error");
    return false;
  }
}

// ---------- плавающие сердечки ----------
(function hearts() {
  const box = document.createElement("div");
  box.className = "hearts-bg";
  const symbols = ["♥", "♡", "❀", "✿"];
  for (let i = 0; i < 18; i++) {
    const s = document.createElement("span");
    s.textContent = symbols[i % symbols.length];
    s.style.left = Math.random() * 100 + "%";
    s.style.fontSize = 12 + Math.random() * 22 + "px";
    s.style.animationDuration = 12 + Math.random() * 16 + "s";
    s.style.animationDelay = -Math.random() * 25 + "s";
    box.appendChild(s);
  }
  document.body.prepend(box);
})();

// ---------- пароль при первом входе ----------
// Хранится не сам пароль, а его отпечаток (SHA-256).
(function gate() {
  const KEY = "portal_unlocked";
  const HASH = "08dd19ebe332aeb67bca30589e54e627232949c7373d3e353f94c21f69a9d9c5";
  if (localStorage.getItem(KEY) === "1") return;

  document.documentElement.classList.add("locked");
  const g = document.createElement("div");
  g.className = "gate";
  g.innerHTML = `
    <form class="gate-card">
      <div class="gate-heart">💗</div>
      <h2>Portal to happy</h2>
      <p>Введи дату нашей встречи, моя врединка</p>
      <input type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="• • • •" required>
      <button class="btn">Войти</button>
      <div class="gate-err"></div>
    </form>`;
  document.body.appendChild(g);
  const form = g.querySelector("form");
  const input = g.querySelector("input");
  setTimeout(() => input.focus(), 100);

  async function sha256(s) {
    if (!window.crypto || !crypto.subtle) return null;
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
  }

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const h = await sha256(input.value.trim());
    if (h === null || h === HASH) {
      localStorage.setItem(KEY, "1");
      g.classList.add("gate-open");
      document.documentElement.classList.remove("locked");
      setTimeout(() => g.remove(), 600);
    } else {
      g.querySelector(".gate-err").textContent = "Не-а, врединка, попробуй ещё 😉";
      form.classList.remove("shake");
      void form.offsetWidth;
      form.classList.add("shake");
      input.select();
    }
  });
})();

// ---------- режим редактирования ----------
// Страница узнаёт о включении/выключении через событие "portal:edit".
(function editMode() {
  const fab = document.createElement("button");
  fab.className = "edit-fab";
  fab.title = "Редактировать";
  fab.textContent = "✏️";

  const bar = document.createElement("div");
  bar.className = "edit-bar";
  bar.innerHTML = `
    <span>✏️ Режим редактирования</span>
    <button data-act="done">Готово</button>
    <button data-act="logout" class="ghost">Выйти</button>`;

  document.body.append(fab, bar);

  function apply() {
    document.body.classList.toggle("editing", Store.editing());
  }
  function changed() {
    apply();
    document.dispatchEvent(new Event("portal:edit"));
  }

  fab.addEventListener("click", () => {
    if (!Store.configured) {
      toast("Сначала подключи Supabase в js/config.js (см. README)", "error");
    } else if (Store.loggedIn()) {
      Store.setEditing(true);
      changed();
    } else {
      openLogin();
    }
  });

  bar.addEventListener("click", async e => {
    const act = e.target.dataset.act;
    if (act === "done") {
      Store.setEditing(false);
      changed();
    }
    if (act === "logout" && confirm("Выйти из режима редактирования на этом устройстве?")) {
      await Store.logout();
      changed();
    }
  });

  function openLogin() {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `
      <form class="modal-card">
        <h3>Вход для редактирования</h3>
        <p>Почта и пароль пользователя, которого ты создал в Supabase. Вход запомнится на этом устройстве.</p>
        <input type="email" name="email" placeholder="Почта" autocomplete="username" required>
        <input type="password" name="password" placeholder="Пароль" autocomplete="current-password" required>
        <div class="modal-err"></div>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-close>Отмена</button>
          <button class="btn">Войти</button>
        </div>
      </form>`;
    document.body.appendChild(m);
    const form = m.querySelector("form");
    form.email.focus();
    m.querySelector("[data-close]").onclick = () => m.remove();
    m.addEventListener("click", e => { if (e.target === m) m.remove(); });
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const err = m.querySelector(".modal-err");
      err.textContent = "Проверяю…";
      try {
        await Store.login(form.email.value.trim(), form.password.value);
        m.remove();
        toast("Можно редактировать ✨");
        changed();
      } catch (ex) {
        err.textContent = ex.message;
      }
    });
  }

  apply();
  // вход восстанавливается из памяти браузера не мгновенно
  Store.ready.then(() => { if (Store.editing()) changed(); });
})();
