// ===== ХРАНИЛИЩЕ (Supabase) =====
// Все списки лежат в одной таблице items:
//   kind — какой список ("links", "gallery", "movies", "compliments", "wishes")
//   id   — номер записи, data — сама запись, sort — порядок
// Фото лежат в хранилище Supabase, в папке (bucket) "photos".
// Читать может кто угодно, менять — только тот, кто вошёл по почте и паролю.
// Пока Supabase не настроен, сайт показывает файлы из папки data/ (только чтение).

const Store = (() => {
  const EDIT_KEY = "portal_edit";
  const cfg = window.PORTAL_CONFIG || {};
  const configured = !!(cfg.supabaseUrl && cfg.supabaseKey && window.supabase);
  // db — для входа и изменений
  const db = configured ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey) : null;
  // pub — только для чтения, без входа: страницы показываются, даже если со входом что-то не так.
  const pub = configured
    ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "portal-public" }
      })
    : null;

  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, bad) => setTimeout(() => bad(new Error("timeout")), ms))]);

  let session = null;
  const ready = db
    ? withTimeout(db.auth.getSession(), 8000).then(({ data }) => { session = data.session; }).catch(() => {})
    : Promise.resolve();
  if (db) db.auth.onAuthStateChange((_e, s) => { session = s; });

  const loggedIn = () => !!session;
  const editing = () => loggedIn() && localStorage.getItem(EDIT_KEY) === "1";

  function human(err) {
    const m = (err && err.message) || String(err);
    if (/Invalid login credentials/i.test(m)) return "Неверная почта или пароль";
    if (/Email not confirmed/i.test(m)) return "Почта не подтверждена: в Supabase отметь пользователя как подтверждённого";
    if (/row-level security|violates|permission denied|Unauthorized|JWT/i.test(m)) return "Нет прав на изменение: выйди и войди заново";
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Нет связи с базой. Проверь интернет или не уснул ли проект в Supabase";
    if (/Bucket not found/i.test(m)) return "В Supabase нет хранилища photos: запусти setup.sql";
    if (/^timeout$/.test(m)) return "База долго не отвечает. Обнови страницу; если не поможет, проверь, не уснул ли проект в Supabase";
    return m;
  }
  const fail = err => { const e = new Error(human(err)); e.cause = err; return e; };

  async function loadFile(name) {
    try {
      const res = await fetch(`data/${name}.json?t=${Date.now()}`, { cache: "no-store" });
      return res.ok ? await res.json() : [];
    } catch (_) {
      return [];
    }
  }

  async function fetchRows(name, client = db) {
    let res;
    try {
      res = await withTimeout(client.from("items").select("id,data").eq("kind", name).order("sort"), 15000);
    } catch (e) {
      throw fail(e);
    }
    if (res.error) throw fail(res.error);
    return res.data.map(r => ({ ...r.data, id: r.id }));
  }

  // Загрузить список
  async function load(name) {
    if (!db) return loadFile(name);
    try {
      return await fetchRows(name, pub);
    } catch (e) {
      console.error(e);
      if (typeof toast === "function") toast("😿 " + e.message, "error");
      return [];
    }
  }

  // Изменить список: fn получает свежий список и возвращает новый.
  // Новые записи добавляются, изменённые обновляются, пропавшие удаляются.
  async function update(name, fn) {
    if (!db) throw new Error("Сначала подключи Supabase в js/config.js");
    if (!loggedIn()) throw new Error("Нужно войти (кнопка ✏️)");
    const old = await fetchRows(name);
    const next = fn(structuredClone(old));
    const keep = new Set(next.map(x => x.id));
    const removed = old.filter(x => !keep.has(x.id)).map(x => x.id);

    if (removed.length) {
      const { error } = await db.from("items").delete().eq("kind", name).in("id", removed);
      if (error) throw fail(error);
    }
    if (next.length) {
      const rows = next.map((item, i) => {
        const { id, ...data } = item;
        return { kind: name, id, data, sort: i };
      });
      const { error } = await db.from("items").upsert(rows, { onConflict: "kind,id" });
      if (error) throw fail(error);
    }
    return next;
  }

  // Сжать фото с телефона (обычно 5–10 МБ) примерно до 300 КБ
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
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return await new Promise(ok => c.toBlob(ok, "image/jpeg", quality));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // Загрузить фото → { src: ссылка для показа, path: имя файла в хранилище }
  async function uploadPhoto(file) {
    if (!db || !loggedIn()) throw new Error("Нужно войти (кнопка ✏️)");
    const blob = await compress(file);
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}.jpg`;
    const { error } = await db.storage.from("photos").upload(path, blob, { contentType: "image/jpeg" });
    if (error) throw fail(error);
    const { data } = db.storage.from("photos").getPublicUrl(path);
    return { src: data.publicUrl, path };
  }

  async function deleteFile(path) {
    if (!db || !path) return;
    const { error } = await db.storage.from("photos").remove([path]);
    if (error) throw fail(error);
  }

  async function login(email, password) {
    if (!db) throw new Error("Сначала подключи Supabase в js/config.js");
    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error) throw fail(error);
    session = data.session;
    localStorage.setItem(EDIT_KEY, "1");
  }

  async function logout() {
    localStorage.removeItem(EDIT_KEY);
    if (db) await db.auth.signOut();
    session = null;
  }

  function setEditing(on) { localStorage.setItem(EDIT_KEY, on ? "1" : "0"); }

  return { configured, ready, loggedIn, editing, load, update, uploadPhoto, deleteFile, login, logout, setEditing };
})();
