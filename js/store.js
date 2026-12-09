// ===== ХРАНИЛИЩЕ =====
// База данных сайта — сам репозиторий на GitHub:
//   data/*.json — списки (ссылки, фильмы, комплименты, желания, галерея)
//   photos/     — фотографии
// Читать может кто угодно (это обычные файлы сайта),
// а изменять — только тот, у кого есть ключ доступа (токен) от GitHub.

const Store = (() => {
  const TOKEN_KEY = "portal_gh_token";
  const EDIT_KEY = "portal_edit";

  function repoInfo() {
    const c = window.PORTAL_CONFIG || {};
    let owner = c.owner || "";
    let repo = c.repo || "Portal_to_happy";
    const branch = c.branch || "main";
    const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
    if (m) {
      if (!owner) owner = m[1];
      const first = location.pathname.split("/").filter(Boolean)[0];
      if (first && !first.includes(".")) repo = first;
    }
    return { owner, repo, branch };
  }

  const token = () => localStorage.getItem(TOKEN_KEY) || "";
  const editing = () => !!token() && localStorage.getItem(EDIT_KEY) === "1";

  // --- base64 для текста с русскими буквами и для картинок ---
  function bytesToB64(bytes) {
    let bin = "";
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(bin);
  }
  const textToB64 = s => bytesToB64(new TextEncoder().encode(s));
  function b64ToText(b64) {
    const bin = atob(b64.replace(/\s/g, ""));
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(u);
  }

  // --- запросы к GitHub ---
  async function api(path, opts = {}, tok = token()) {
    const { owner, repo } = repoInfo();
    if (!owner) {
      throw new Error("Не знаю твой ник на GitHub: впиши его в js/config.js");
    }
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
      ...opts,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${tok}`,
        Accept: "application/vnd.github+json",
        ...(opts.body ? { "Content-Type": "application/json" } : {})
      }
    });
    if (!res.ok) {
      let msg = "";
      try { msg = (await res.json()).message; } catch (_) {}
      const err = new Error(humanError(res.status, msg));
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  function humanError(status, msg) {
    if (status === 401) return "Ключ доступа не подходит или устарел";
    if (status === 403) return "У ключа нет прав на запись в репозиторий";
    if (status === 404) return "Не найдено (проверь ник и название репозитория)";
    if (status === 409) return "Кто-то только что изменил то же самое, попробуй ещё раз";
    if (status === 422) return "GitHub не принял изменения: " + msg;
    return `Ошибка GitHub ${status}${msg ? ": " + msg : ""}`;
  }

  async function getFile(path) {
    const { branch } = repoInfo();
    const j = await api(`/contents/${path}?ref=${branch}&t=${Date.now()}`);
    return { sha: j.sha, text: j.content ? b64ToText(j.content) : "" };
  }

  async function putFile(path, b64, message, sha) {
    const { branch } = repoInfo();
    return api(`/contents/${path}`, {
      method: "PUT",
      body: JSON.stringify({ message, content: b64, branch, ...(sha ? { sha } : {}) })
    });
  }

  // --- публичные функции ---

  // Загрузить список. В режиме редактирования — свежий прямо из GitHub,
  // иначе — обычный файл сайта.
  async function load(name) {
    if (editing()) {
      try {
        return JSON.parse((await getFile(`data/${name}.json`)).text || "[]");
      } catch (e) {
        if (e.status === 404) return [];
        console.warn("GitHub недоступен, читаю файл сайта", e);
      }
    }
    try {
      const res = await fetch(`data/${name}.json?t=${Date.now()}`, { cache: "no-store" });
      return res.ok ? await res.json() : [];
    } catch (e) {
      console.warn(e);
      return [];
    }
  }

  // Изменить список: fn получает свежий список и возвращает новый.
  async function update(name, fn, message) {
    const path = `data/${name}.json`;
    for (let attempt = 0; ; attempt++) {
      let sha, list = [];
      try {
        const f = await getFile(path);
        sha = f.sha;
        list = JSON.parse(f.text || "[]");
      } catch (e) {
        if (e.status !== 404) throw e;
      }
      const next = fn(list);
      try {
        await putFile(path, textToB64(JSON.stringify(next, null, 2) + "\n"), message, sha);
        return next;
      } catch (e) {
        if ((e.status === 409 || e.status === 422) && attempt < 2) continue;
        throw e;
      }
    }
  }

  // Сжать фото с телефона (обычно 5–10 МБ) до ~300 КБ
  async function compress(file, max = 1600, quality = 0.85) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, bad) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = () => bad(new Error("Не получилось открыть фото"));
        i.src = url;
      });
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * k);
      const h = Math.round(img.naturalHeight * k);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", quality));
      return new Uint8Array(await blob.arrayBuffer());
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function uploadPhoto(file) {
    const bytes = await compress(file);
    const path = `photos/${Date.now()}.jpg`;
    await putFile(path, bytesToB64(bytes), "Новое фото");
    return path;
  }

  async function deleteFile(path, message) {
    const { branch } = repoInfo();
    try {
      const j = await api(`/contents/${path}?ref=${branch}&t=${Date.now()}`);
      await api(`/contents/${path}`, {
        method: "DELETE",
        body: JSON.stringify({ message, sha: j.sha, branch })
      });
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }

  // В режиме редактирования новые фото показываем напрямую из репозитория,
  // потому что сайту нужна минута, чтобы обновиться.
  function photoUrl(src) {
    if (!src || /^(https?:|data:)/.test(src)) return src;
    const { owner, repo, branch } = repoInfo();
    if (editing() && owner) {
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${src}`;
    }
    return src;
  }

  async function login(tok) {
    const j = await api("", {}, tok);
    if (!j.permissions || !j.permissions.push) {
      throw new Error("У этого ключа нет права записи (Contents: Read and write)");
    }
    localStorage.setItem(TOKEN_KEY, tok);
    localStorage.setItem(EDIT_KEY, "1");
  }

  function setEditing(on) { localStorage.setItem(EDIT_KEY, on ? "1" : "0"); }
  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EDIT_KEY);
  }

  return { repoInfo, token, editing, load, update, uploadPhoto, deleteFile, photoUrl, login, logout, setEditing };
})();
