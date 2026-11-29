// RLabGrader — interfaz. La IA solo sugiere; nada se envía sin "Confirmar".
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const S = { evals: [], info: null, students: [], cur: -1, student: null, item: 0, fr: [], ai: null, rr: null, q: "", edit: null, editing: false, qc: [], aiReady: new Set(), stats: null };

async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || j.detail || r.statusText);
  return j;
}
const post = (p, body) => api(p, { method: "POST", body: JSON.stringify(body || {}) });
async function busy(btn, fn) {
  btn.disabled = true;
  try { return await fn(); } catch (e) { alert(e.message); } finally { btn.disabled = false; }
}
const LS = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
             set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const fmt = (x) => (Math.round(x * 100) / 100).toString();
const hl = (code) => { try { return hljs.highlight(code, { language: "r" }).value; } catch { return esc(code); } };
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const dryRun = () => !$("#live").checked;  // interruptor: encendido = envío real
const visible = (s) => !S.q || fold(s.name).includes(S.q);
function renderMode() {
  const live = $("#live").checked;
  $("#mode").textContent = live ? "Envío real a Canvas" : "Modo prueba: no envía";
  $("#mode").className = live ? "live" : "dry";
}
// Fórmulas LaTeX en enunciados (solo \( \), \[ \] y $$ $$: el $ suelto se usa para dinero)
function renderMath(root) {
  if (!window.renderMathInElement || !root) return;
  root.querySelectorAll(".item details pre, .ctx pre, .opts li").forEach((el) =>
    renderMathInElement(el, {
      delimiters: [{ left: "$$", right: "$$", display: true }, { left: "\\[", right: "\\]", display: true },
                   { left: "\\(", right: "\\)", display: false }],
      ignoredTags: ["script", "noscript", "style", "textarea", "code", "option"],
      throwOnError: false,
    }));
}
// ---------- código editado (solo local: no se envía a Canvas; la IA y R usan esta versión) ----------
const editKey = () => `edit:${S.info?.id}:${S.students[S.cur]?.user_id}`;
const isEdited = () => S.edit != null && S.student && S.edit !== S.student.code;
const curCode = () => (isEdited() ? S.edit : S.student?.code ?? "");
const editBody = () => (isEdited() ? { code: S.edit } : {});
function saveEdit() { if (isEdited()) LS.set(editKey(), S.edit); else { try { localStorage.removeItem(editKey()); } catch {} } }
const PENCIL = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.3 1.7a1.5 1.5 0 0 1 2.1 0l.9.9a1.5 1.5 0 0 1 0 2.1L5.5 13.5 2 14l.5-3.5z"/></svg>';
function codeBar(here = S.editing) {
  const ed = isEdited();
  return `<div class="codebar">
    <span class="notorig" ${ed ? "" : "hidden"}>⚠ No es el original</span>
    <button class="cb-btn" data-act="restore" title="Volver al código original del alumno" ${ed ? "" : "hidden"}>↺ Restablecer</button>
    ${here ? '<button class="cb-btn on" data-act="done" title="Terminar de editar y ejecutar R con el cambio">✓ Listo</button>'
      : `<button class="cb-btn icon" data-act="edit" title="Editar el código (solo en tu computador). Atajo: e">${PENCIL}</button>`}
  </div>`;
}
// Recuadro del código del alumno, editable en el mismo lugar.
// where: "full" (todo el código) o el índice de la pregunta del taller (solo su fragmento).
function codeBox(numbered = false, emptyHtml = '<p class="bad nocode">(no entregó código)</p>', where = "full", ranges = null) {
  const here = S.editing && S.editAt === where;
  const code = here && S.span ? S.span.text : curCode();
  const body = here
    ? `<textarea id="code-edit" spellcheck="false" rows="${Math.min(30, Math.max(6, code.split("\n").length + 1))}">${esc(code)}</textarea>`
    : code.trim() ? codeBlock(code, ranges, numbered) : `<div class="nocode">${emptyHtml}</div>`;
  return `<div class="codebox ${here ? "editing" : ""} ${isEdited() ? "edited" : ""}" data-where="${where}">${codeBar(here)}${body}</div>`;
}
// Editar solo el fragmento de una pregunta: se reemplazan esas líneas dentro del código completo y
// se corren las líneas de las demás preguntas, así todas siguen ubicadas.
function spanInput(text) {
  const sp = S.span, lines = text.split("\n"), len = lines.length, delta = len - sp.len;
  sp.text = text;
  S.edit = [...sp.prefix, ...lines, ...sp.suffix].join("\n");
  const map = {};
  for (const [n, rs] of Object.entries(sp.frags0)) {
    map[n] = +n === sp.n ? [[sp.a, sp.a + len - 1]]
      : rs.map(([x, y]) => (x > sp.b ? [x + delta, y + delta] : [x, y]));
  }
  S.localFrags = { code: S.edit, map };
}
function refreshBars() {  // al escribir: actualizar avisos sin redibujar (no perder el cursor)
  const ed = isEdited();
  document.querySelectorAll(".codebox").forEach((b) => b.classList.toggle("edited", ed));
  document.querySelectorAll(".codebar .notorig, .codebar [data-act=restore]").forEach((el) => (el.hidden = !ed));
}
function wireEditor() {
  const ta = $("#code-edit");
  if (ta) {
    ta.oninput = () => {
      if (S.span) spanInput(ta.value); else { S.edit = ta.value; S.localFrags = null; }
      S.frags = null; saveEdit(); refreshBars();
    };
    ta.onkeydown = (e) => {
      if (e.key === "Tab") { e.preventDefault(); ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end"); ta.oninput(); }
      if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); e.stopPropagation(); runR(); }
      if (e.key === "Escape") { e.preventDefault(); stopEditing(); }
    };
  }
  document.querySelectorAll("#student [data-act]").forEach((b) => (b.onclick = (e) => {
    e.stopPropagation(); e.preventDefault();
    const a = b.dataset.act;
    if (a === "edit") { const w = b.closest(".codebox")?.dataset.where; openEditor(w == null || w === "full" ? "full" : +w); }
    else if (a === "done") stopEditing();
    else if (a === "restore") restoreCode();
  }));
}
function openEditor(where = "full") {
  if (!S.student?.items.length) return;
  S.span = null; S.editAt = "full";
  const it = typeof where === "number" ? S.student.items[where] : null;
  const f = it && fragmentOf(it);
  if (f?.lines?.length) {  // taller: solo el fragmento de esta pregunta
    const a = Math.min(...f.lines.map((r) => r[0])), b = Math.max(...f.lines.map((r) => r[1]));
    const all = curCode().split("\n"), frags0 = {};
    S.student.items.forEach((x) => { const g = fragmentOf(x); if (g?.lines?.length) frags0[x.n] = g.lines; });
    S.span = { n: it.n, a, b, len: b - a + 1, prefix: all.slice(0, a - 1), suffix: all.slice(b),
               text: all.slice(a - 1, b).join("\n"), frags0 };
    S.editAt = where;
    if (S.item !== where) { S.item = where; renderGrade(); renderAI(); }
  }
  S.editing = true; S.editStart = curCode();
  renderStudent();
  const ta = $("#code-edit"); ta?.focus(); ta?.setSelectionRange(0, 0); ta?.scrollIntoView({ block: "nearest" });
}
function stopEditing() {
  const changed = S.editStart != null && curCode() !== S.editStart;
  S.editing = false; S.span = null; S.editStart = null;
  renderStudent();
  if (changed && isTaller()) runR();  // "¿y si…?": ver de inmediato si con el arreglo funciona el resto
}
function restoreCode() {
  if (isEdited() && !confirm("¿Descartar tus cambios y volver al código original del alumno?")) return;
  S.edit = null; S.frags = null; S.localFrags = null; S.span = null; S.rr = null; saveEdit();
  renderStudent();
}
const isTaller = () => S.student?.items.length > 1 || S.info?.type === "taller";

// ---------- inicio ----------
// ---------- configuración (⚙): claves en .env ----------
const KEYS = ["CANVAS_TOKEN", "COURSE_ID", "GROQ_API_KEY", "CANVAS_URL", "AI_PROVIDER", "GEMINI_API_KEY", "GEMINI_MODEL"];
const SECRETS = ["CANVAS_TOKEN", "GROQ_API_KEY", "GEMINI_API_KEY"];
// Costo aproximado por sugerencia de taller (~5.000 tokens de entrada y ~2.000-3.000 de salida),
// según los precios publicados por Google a fines de 2026 (pueden cambiar).
const GEMINI_COST = {
  "gemini-3.5-flash-lite": "≈ US$ 0,006 por sugerencia de taller (≈ US$ 0,30 por 50 alumnos).",
  "gemini-3.8-flash": "≈ US$ 0,01 por sugerencia de taller (≈ US$ 0,55 por 50 alumnos). Precio de lanzamiento hasta el 31-dic-2026; luego aprox. el doble.",
  "gemini-3.1-pro": "≈ US$ 0,05 por sugerencia de taller (≈ US$ 2,30 por 50 alumnos).",
};
function setGeminiModel(m) {
  const pick = $("#set-GEMINI_MODEL_PICK"), known = [...pick.options].some((o) => o.value === m);
  pick.value = known ? m : "__otro";
  $("#set-GEMINI_MODEL").value = m;
  syncGeminiModel();
}
function syncGeminiModel() {
  const v = $("#set-GEMINI_MODEL_PICK").value, other = v === "__otro";
  $("#set-GEMINI_MODEL").hidden = !other;
  if (!other) $("#set-GEMINI_MODEL").value = v;
  $("#gemini-cost").innerHTML = (other ? "Escribe el nombre del modelo. " : esc(GEMINI_COST[v] || "") + " ") +
    "Presiona <b>Probar</b> para ver los modelos disponibles con tu clave.";
}
function showProvider() {  // muestra solo los campos del proveedor elegido
  const p = $("#set-AI_PROVIDER").value;
  document.querySelectorAll("#dlg-settings .ai-groq").forEach((el) => (el.hidden = p !== "groq"));
  document.querySelectorAll("#dlg-settings .ai-gemini").forEach((el) => (el.hidden = p !== "gemini"));
}
async function openSettings(firstTime = false) {
  const st = await api("/api/settings");
  for (const k of KEYS) $("#set-" + k).value = "";
  $("#set-AI_PROVIDER").value = st.AI_PROVIDER.hint || "groq";
  setGeminiModel(st.GEMINI_MODEL.hint || "gemini-3.8-flash");
  showProvider();
  for (const k of SECRETS) $("#set-" + k).type = "password";
  for (const k of SECRETS) {
    $("#set-" + k).placeholder = st[k].set ? `••••••••${st[k].hint}` : "Pega aquí la clave";
  }
  $("#set-COURSE_ID").placeholder = st.COURSE_ID.set ? st.COURSE_ID.hint : "ej. 106099";
  $("#set-CANVAS_URL").placeholder = st.CANVAS_URL.hint;
  for (const k of ["CANVAS_TOKEN", "COURSE_ID", "GROQ_API_KEY", "GEMINI_API_KEY"]) {
    $("#st-" + k).innerHTML = st[k].set ? '<span class="pill ok">✓ configurado</span>' : (k.endsWith("API_KEY") ? '<span class="pill">sin configurar</span>' : '<span class="pill bad">falta</span>');
  }
  $("#set-msg").innerHTML = firstTime ? '<div class="note warn">Para empezar, completa el <b>token de Canvas</b> y el <b>número del curso</b>.</div>' : "";
  if (!$("#dlg-settings").open) $("#dlg-settings").showModal();
}
const settingsValues = () => Object.fromEntries(KEYS.map((k) => [k, $("#set-" + k).value.trim() || null]));
function showTest(r) {
  const line = (x) => x ? `<div class="${x.ok ? "ok" : "bad"}">${x.ok ? "✓" : "✗"} ${esc(x.msg)}</div>` : "";
  const p = r.ai?.provider || $("#set-AI_PROVIDER").value;
  $("#set-msg").innerHTML = line(r.canvas) + line(p === "gemini" ? r.gemini : r.groq);
  if (r.gemini?.models?.length) {  // modelos disponibles con la clave: los más nuevos primero
    const ms = [...r.gemini.models].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    $("#gemini-models").innerHTML = ms.map((m) => `<option value="${esc(m)}">`).join("");
  }
}
async function saveSettings() {
  const vals = settingsValues();
  if (!Object.values(vals).some(Boolean)) { $("#set-msg").innerHTML = '<span class="muted">No escribiste nada nuevo.</span>'; return; }
  showTest(await post("/api/settings/test", vals));
  if ([...$("#set-msg").querySelectorAll(".bad")].length && !confirm("Alguna prueba falló. ¿Guardar de todas formas?")) return;
  const st = await post("/api/settings", vals);
  await openSettings();
  $("#set-msg").insertAdjacentHTML("afterbegin", '<div class="ok"><b>✓ Guardado.</b></div>');
  if (st.ready && !S.evals.length) await init();
}

async function init() {
  const cfg = await api("/api/settings");
  if (!cfg.ready) {
    $("#list").innerHTML = '<div class="empty"><p>Falta configurar tus claves. Presiona <b>⚙</b> arriba a la derecha.</p></div>';
    return openSettings(true);
  }
  const [evals, groups] = await Promise.all([api("/api/assessments"), api("/api/groups")]);
  S.evals = evals;
  const opt = (t, label) => {
    const xs = evals.filter((e) => e.type === t);
    return xs.length ? `<optgroup label="${label}">${xs.map((e) => `<option value="${e.id}">${esc(e.name.trim())}</option>`).join("")}</optgroup>` : "";
  };
  $("#sel-eval").innerHTML = opt("bono", "Bonos") + opt("taller", "Talleres");
  $("#sel-group").innerHTML = groups.map((g) => `<option>${esc(g)}</option>`).join("");
  for (const k of ["eval", "group"]) if (LS.get(k) && [...$("#sel-" + k).options].some((o) => o.value === LS.get(k))) $("#sel-" + k).value = LS.get(k);
  renderMode();
}

async function load(refresh = false) {
  const aid = $("#sel-eval").value, group = $("#sel-group").value;
  ["eval", "group"].forEach((k) => LS.set(k, $("#sel-" + k).value));
  $("#list").innerHTML = '<p class="muted">Cargando desde Canvas…</p>';
  const r = await api(`/api/eval/${aid}?group=${encodeURIComponent(group)}&refresh=${refresh}`);
  S.info = r.info; S.students = r.students; S.cur = -1; S.aiReady = new Set(); S.stats = null;
  $("#student").innerHTML = "";
  renderList();
  pollStats(r.info.id);
  pollBatch(r.info.id, true);
  const first = S.students.findIndex((s) => s.status === "pendiente" && visible(s));
  select(first >= 0 ? first : S.students.findIndex((s) => s.status === "revisado" && visible(s)));
}

// ---------- lista ----------
const ORDER = { pendiente: "Pendientes", revisado: "Ya revisados", sin_entrega: "Sin entrega", no_encontrado: "No encontrados en Canvas" };
function renderList() {
  let html = "";
  for (const [st, title] of Object.entries(ORDER)) {
    const rows = S.students.map((s, i) => [s, i]).filter(([s]) => s.status === st && visible(s));
    if (!rows.length) continue;
    html += `<h4>${title} <span class="n">${rows.length}</span></h4>`;
    for (const [s, i] of rows) {
      const app = s.app ? `<span class="badge" title="Enviado desde esta app">${s.app.dry_run ? "prueba" : "✓ app"}</span>` : "";
      const base = s.base_missing ? '<span class="badge warnb" title="No marcó el punto base">sin base</span>' : "";
      const ai = S.aiReady.has(s.user_id) ? '<span class="ai-ready" title="Sugerencia IA lista">✨</span>' : "";
      const warn = s.warnings.length ? `<span class="warn" title="${esc(s.warnings.join("; "))}">⚠</span>` : "";
      const sc = s.score != null && st !== "sin_entrega" ? `<span class="badge">${fmt(s.score)}</span>` : "";
      html += `<div class="st ${i === S.cur ? "sel" : ""}" data-i="${i}"><span class="dot ${st}"></span>
        <span class="nm" title="${esc(s.name)}${s.group ? ` · ${esc(s.group)}` : ""}${s.day ? ` · día ${esc(s.day)}` : ""}${s.section ? ` · ${esc(s.section)}` : ""}">${esc(s.name)}</span>${warn}${ai}${base}${app}${sc}</div>`;
    }
  }
  $("#list").innerHTML = html || (S.q ? `<p class="muted nohit">Ningún alumno coincide con “${esc($("#search").value)}”.</p>` : '<p class="muted">Sin alumnos.</p>');
  $("#list").querySelectorAll(".st").forEach((el) => (el.onclick = () => select(+el.dataset.i)));
  const done = S.students.filter((s) => s.status === "revisado" || s.app).length;
  const total = S.students.filter((s) => s.status !== "sin_entrega" && s.status !== "no_encontrado").length;
  $("#progress").innerHTML = `<b>${done}</b> de ${total} revisados`;
  $("#progress-bar").style.width = total ? `${(100 * done) / total}%` : "0";
  $("#meter").hidden = false;
}

// ---------- estadísticas de la evaluación (claves sospechosas) ----------
async function pollStats(aid) {
  $("#stats-bar").hidden = false;
  $("#stats-bar").innerHTML = '<span class="small muted">Revisando respuestas de todo el curso…</span>';
  for (let t = 0; t < 60; t++) {
    if (S.info?.id !== aid) return;
    const r = await api(`/api/eval/${aid}/stats`).catch(() => null);
    if (r?.ready) { S.stats = r; renderStats(); return; }
    await new Promise((res) => setTimeout(res, 3000));
  }
  $("#stats-bar").hidden = true;
}
function renderStats() {
  const r = S.stats;
  if (!r) return;
  const n = r.alerts.length;
  $("#stats-bar").innerHTML = n
    ? `<button class="stats-alert" id="btn-stats">⚠ ${n} pregunta${n > 1 ? "s" : ""} con posible error en la pauta</button>`
    : '<button class="stats-ok quiet" id="btn-stats">Estadísticas por pregunta</button>';
  $("#btn-stats").onclick = openStats;
}
function openStats() {
  const r = S.stats;
  const alerts = r.alerts.map((a) => `<div class="note warn small"><b>${esc(a.text)}</b><br>${esc(a.message)}</div>`).join("");
  const rows = r.questions.map((q) => `<tr class="${q.alert ? "alert" : ""}"><td>${esc(q.text)}</td>
    <td class="num">${q.answered}</td><td class="num">${q.correct}</td>
    <td class="num"><span class="bar"><i style="width:${q.pct ?? 0}%"></i></span> ${q.pct ?? "—"}%</td><td>${q.alert ? "⚠" : ""}</td></tr>`).join("");
  $("#stats-body").innerHTML = alerts + `<table class="stats"><thead><tr><th>Pregunta</th><th>Resp.</th><th>Correctas</th><th>% correctas</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">Sin datos</td></tr>'}</tbody></table>`;
  $("#dlg-stats").showModal();
}

// ---------- sugerencia IA para todos los pendientes ----------
let batchTimer = null;
async function startBatch() {
  if (!S.info) return;
  const st = await api(`/api/eval/${S.info.id}/suggest_all`).catch(() => null);
  if (st?.running) {
    if (confirm("¿Detener la sugerencia IA en lote?")) { await post(`/api/eval/${S.info.id}/suggest_all/cancel`); pollBatch(S.info.id); }
    return;
  }
  const n = S.students.filter((s) => s.status === "pendiente").length;
  if (!n) return alert("No hay alumnos pendientes en este grupo.");
  if (!confirm(`Se pedirá la sugerencia IA de ${n} alumno(s) pendientes, uno tras otro, en segundo plano.\n\n` +
    "Con Groq gratis tarda ~1 minuto por alumno en talleres; con Gemini es más rápido pero usa tus créditos.\n" +
    "Puedes seguir corrigiendo mientras tanto. ¿Continuar?")) return;
  await post(`/api/eval/${S.info.id}/suggest_all`, { group: $("#sel-group").value });
  pollBatch(S.info.id);
}
async function pollBatch(aid, once = false) {
  clearTimeout(batchTimer);
  const st = await api(`/api/eval/${aid}/suggest_all`).catch(() => null);
  if (!st || S.info?.id !== aid) return;
  const before = S.aiReady.size;
  st.ready.forEach((u) => S.aiReady.add(u));
  if (S.aiReady.size !== before) renderList();
  const err = st.errors.length ? ` · <span class="warn" title="${esc(st.errors.map((e) => e.error).join("\n"))}">${st.errors.length} con error</span>` : "";
  if (st.running) {
    $("#ai-all-msg").innerHTML = `Sugerencias IA: <b>${st.done}</b> de ${st.total}${err} · <a href="#" id="ai-all-stop">detener</a>`;
    $("#btn-ai-all").textContent = "✨ IA en lote: en curso…";
    $("#ai-all-stop").onclick = (e) => { e.preventDefault(); post(`/api/eval/${aid}/suggest_all/cancel`).then(() => pollBatch(aid)); };
    batchTimer = setTimeout(() => pollBatch(aid), 3000);
  } else {
    $("#btn-ai-all").textContent = "✨ IA para todos los pendientes";
    $("#ai-all-msg").innerHTML = st.total ? `Listas ${st.ready.length} de ${st.total} sugerencias${err}. Aparecen al abrir cada alumno (✨ en la lista).` : "";
  }
}

// ---------- alumno ----------
async function select(i) {
  const s = S.students[i];
  if (!s) return;
  S.cur = i; S.item = 0; S.ai = null; S.rr = null; S.edit = null; S.editing = false; S.span = null; S.localFrags = null; S.frags = null; S.aiCode = null; renderList();
  $("#list .st.sel")?.scrollIntoView({ block: "nearest" });
  $("#grade-msg").textContent = ""; $("#comment").value = ""; $("#custom").value = "";
  if (!s.user_id || s.status === "sin_entrega") {
    S.student = null; S.fr = []; S.addBase = false;
    $("#student").innerHTML = `<div class="card sheet-head"><h3>${esc(s.name)}</h3><p class="muted">${s.user_id ? "No respondió esta evaluación." : "No se encontró en Canvas."}</p>
      ${s.warnings.map((w) => `<div class="note warn small">⚠ ${esc(w)}</div>`).join("")}</div>`;
    renderGrade(); renderAI(); return;
  }
  $("#student").innerHTML = '<p class="muted">Cargando…</p>';
  const st = await api(`/api/eval/${S.info.id}/student/${s.user_id}`);
  if (S.students[S.cur] !== s) return;
  S.student = st;
  S.fr = st.items.map(() => null);
  S.qc = st.items.map(() => "");
  S.addBase = !!st.base_can_add;  // no marcó el punto base: por defecto se le asigna en la pregunta de código
  $("#comment").value = withBase("");
  const saved = LS.get(editKey());
  if (saved != null && saved !== st.code) { S.edit = saved; }
  renderStudent(); renderGrade(); renderAI();
  if (S.aiReady.has(s.user_id)) askAI();  // ya calculada en el lote: sale de la caché al instante
  $("#center").scrollTop = 0;
}

function codeBlock(code, ranges = null, numbered = false) {
  const lines = code.split("\n");
  const want = (n) => !ranges || ranges.some(([a, b]) => n >= a && n <= b);
  let out = "", prev = 0;
  lines.forEach((l, k) => {
    const n = k + 1;
    if (!want(n)) return;
    if (ranges && prev && n !== prev + 1) out += '<span class="gap">⋯</span>\n';
    out += (numbered || ranges ? `<span class="ln">${n}</span>` : "") + hl(l) + "\n";
    prev = n;
  });
  return `<pre class="code"><code class="hljs">${out}</code></pre>`;
}

function fragmentOf(it) {
  // las líneas de la IA solo sirven si la IA vio este mismo código
  const ai = S.aiCode === curCode() ? S.ai?.items?.find((x) => x.n === it.n) : null;
  const own = isEdited() ? S.frags?.[it.n] : { lines: it.fragment_lines, source: it.fragment_source };
  if (own?.source === "comentarios") return { lines: own.lines, src: "según los títulos del alumno" };
  const loc = isEdited() && S.localFrags?.code === curCode() ? S.localFrags.map[it.n] : null;
  if (loc?.length) return { lines: loc, src: "ubicado antes de tu edición" };
  if (ai?.lineas?.length) return { lines: ai.lineas, src: "ubicado por la IA (verifica)" };
  return null;
}

function renderStudent() {
  const s = S.students[S.cur], st = S.student;
  const taller = isTaller();
  const head = `<div class="card sheet-head"><div class="row" style="justify-content:space-between">
      <h3>${esc(s.name)}</h3><a class="small" href="${st.speedgrader}" target="_blank" rel="noopener">abrir en SpeedGrader ↗</a></div>
    <div class="grade muted">Nota actual en Canvas: <b>${st.score != null ? fmt(st.score) : "—"}</b> / ${st.points_possible} · ${st.status}${st.late ? ' · <span class="bad">atrasado</span>' : ""}</div>
    ${s.warnings.map((w) => `<div class="note warn small">⚠ ${esc(w)}</div>`).join("")}
    ${st.bonos ? `<div class="note bonos small" title="${st.bonos.missing.length ? "No entregó: " + esc(st.bonos.missing.join(", ")) : "Entregó todos los bonos"}">📚 Entregó <b>${st.bonos.done} de ${st.bonos.total}</b> bonos${st.bonos.missing.length && st.bonos.missing.length <= 4 ? ` <span class="muted">(le faltan: ${esc(st.bonos.missing.join(", "))})</span>` : ""} <span class="muted">· solo informativo</span></div>` : ""}
    ${st.base_missing ? `<div class="note warn small">⚠ <b>No marcó el punto base</b>: ${st.base_can_add ? "Por defecto se le asigna en la pregunta de código (casilla en «Tu corrección»)." : "Canvas no le dio ese punto y la entrega no tiene pregunta de código donde asignarlo."}</div>` : ""}
    ${st.comments.map((c) => `<div class="note msg small"><b>${esc(c.author)}</b>: ${esc(c.text)}</div>`).join("")}
    <details class="ctx"><summary class="small">Contexto${st.files.length ? " · BD: " + st.files.map(esc).join(", ") : ""}</summary><pre>${esc(st.context)}</pre></details></div>`;

  const items = st.items.map((it, k) => {
    const mark = (it.canvas_correct === true ? '<span class="chip ok">✔ correcta</span>' : it.canvas_correct === false ? '<span class="chip bad">✘ incorrecta</span>' : "") +
      (it.canvas_flag != null && it.canvas_flag !== it.canvas_correct
        ? ` <span class="muted" title="Canvas guardó esta marca al momento de la entrega; después cambió la clave de la pregunta o se ajustó el puntaje. Aquí se compara con la clave actual.">(al entregar Canvas la marcó ${it.canvas_flag ? "✔" : "✘"})</span>` : "");
    const opts = Object.values(it.answer_q.options || {});
    const optHtml = opts.length ? `<ul class="opts">${opts.map((o) => `<li class="${o === it.answer_q.correct ? "right" : ""} ${o === it.answer_text ? "chosen" : ""}">${esc(o)}</li>`).join("")}</ul>` : "";
    const frag = fragmentOf(it);
    let codeHtml = "";
    const noCode = S.info.pauta_extra ? '<p class="muted">(no entregó código — ver excepción de esta evaluación)</p>' : '<p class="bad">(no entregó código)</p>';
    const srcTag = st.code_source === "buzón" ? '<div class="small buzon">📥 Código recibido en el buzón aparte (solo local, no está en Canvas)</div>' : "";
    if (!taller) codeHtml = srcTag + codeBox(false, noCode);
    else if (frag) codeHtml = `<div class="small muted">Código de esta pregunta — ${frag.src}${isEdited() ? " · versión editada" : ""}</div>${codeBox(false, noCode, k, frag.lines)}`;
    else if (isEdited()) codeHtml = `<div class="small warn">Código editado: ejecuta R o pide la IA para ubicar esta pregunta, o revisa el código completo.</div>`;
    else codeHtml = `<div class="small warn">No se identificó el código de esta pregunta (pide la sugerencia IA o revisa el código completo).</div>`;
    return `<div class="card item ${taller && k === S.item ? "active" : ""}" data-k="${k}">
      <div class="row qhead"><span class="qlabel">${taller ? `${esc(it.label)}<small>${fmt(it.points)} pts</small>` : "Pregunta"}</span>
        <span class="small">${mark} <span class="muted">(Canvas: ${fmt(it.canvas_points)})</span></span></div>
      <details ${it.answer_q.text.length < 450 ? "open" : ""}><summary class="small muted">Enunciado</summary><pre>${esc(it.answer_q.text)}</pre></details>
      ${optHtml}
      <div class="small answer">Respuesta: <b>${esc(it.answer_text)}</b>${opts.length ? "" : ` <span class="muted">· correcta: ${esc(it.answer_q.correct || "?")}</span>`}</div>
      ${it.key_alert ? `<div class="note warn small key-alert">⚠ ${esc(it.key_alert)}</div>` : ""}
      ${codeHtml}
    </div>`;
  }).join("");

  const full = taller ? `<details class="card fullcode" ${(S.editing && S.editAt === "full") || isEdited() || st.items.some((it) => !fragmentOf(it)) ? "open" : ""}>
      <summary><b>Código completo</b> <span class="small muted">(${st.code.split("\n").length} líneas)</span></summary>
      ${codeBox(true)}</details>` : "";
  $("#student").innerHTML = head + (items || '<div class="card muted">Sin preguntas respondidas.</div>') + full + renderRun();
  wireEditor();
  renderMath($("#student"));
  if (taller) $("#student").querySelectorAll(".item").forEach((el) => (el.onclick = (e) => {
    if (e.target.closest("summary,a")) return;
    setItem(+el.dataset.k, false);
  }));
}

function renderRun() {
  const r = S.rr;
  if (!r) return "";
  if (r.error) return `<div class="card bad small">${esc(r.error)}</div>`;
  const nErr = (r.stderr.match(/^Error/gm) || []).length;
  const st = r.system_error ? '<span class="warn">falla del computador</span>' : r.timed_out ? '<span class="bad">tiempo excedido</span>' : r.ok ? '<span class="ok">sin errores</span>' : `<span class="bad">${nErr || ""} error(es)</span>`;
  const sys = r.system_error ? `<div class="note warn small">⚠ R se interrumpió por un problema de este computador, <b>no del código del alumno</b>: <code>${esc(r.system_error)}</code>. Lo que no alcanzó a ejecutarse no se puede juzgar con esta salida.</div>` : "";
  const ch = r.changes.length ? `<details class="small"><summary>${r.changes.length} ajuste(s) automático(s)</summary><ul>${r.changes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></details>` : "";
  const plots = (r.plots || []).map((p, k) => `<a href="${p}" target="_blank"><img src="${p}" alt="Gráfico ${k + 1}"></a>`).join("");
  return `<div class="card ${r.edited ? "run-edited" : ""}"><b>Ejecución en R</b>${r.edited ? ' <span class="chip warn">código editado</span>' : ""} · ${st}${sys}${ch}
    <pre class="out">${esc(r.stdout)}${r.timed_out ? `<span class="err">\n${esc(r.stderr)}</span>` : ""}</pre>
    ${plots ? `<div class="plots">${plots}</div>` : ""}</div>`;
}

// ---------- puntaje ----------
function setItem(k, scroll = true) {
  if (!S.student || k < 0 || k >= S.student.items.length) return;
  S.item = k; $("#custom").value = "";
  document.querySelectorAll("#student .item").forEach((el) => el.classList.toggle("active", +el.dataset.k === k));
  if (scroll) document.querySelector(`#student .item[data-k="${k}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  renderGrade(); renderAI();
}
function total() {
  const st = S.student;
  return st ? st.items.reduce((a, it, k) => a + (S.fr[k] ?? 0) * it.points, 0) + (st.base_points || 0)
    + (S.addBase ? st.base_value || 0 : 0) : 0;
}
// Punto base asignado en la pregunta de código: el comentario lo indica (se puede borrar a mano)
const BASE_NOTE = "*Punto base añadido";
const stripBase = (text) => text.split("\n").filter((l) => l.trim() !== BASE_NOTE).join("\n").trim();
function withBase(text) {
  const rest = stripBase(text);
  return S.addBase ? (rest ? rest + "\n" + BASE_NOTE : BASE_NOTE) : rest;
}
function renderGrade() {
  const st = S.student, lv = S.info?.rubric || [];
  const items = st?.items || [];
  const sug = S.ai?.items?.find((x) => x.n === items[S.item]?.n)?.puntaje;
  const tabs = items.length > 1 ? `<div class="tabs">${items.map((it, k) =>
    `<button data-k="${k}" class="${k === S.item ? "on" : ""}">${esc(it.label)}${S.qc[k] ? " 💬" : ""}<br><small>${S.fr[k] == null ? "—" : fmt(S.fr[k] * it.points) + "/" + fmt(it.points)}</small></button>`).join("")}</div>` : "";
  const cur = S.fr[S.item];
  $("#levels").innerHTML = tabs + lv.map((l) => `<button data-v="${l.score}" class="lvl ${cur === l.score ? "on" : ""}" title="${esc(l.note)}">
      <b>${l.score}</b><span class="desc">${esc(l.description)}${sug === l.score ? '<span class="sug">IA sugiere</span>' : ""}</span></button>`).join("") +
    (S.info?.rubric_note ? `<div class="small muted">${esc(S.info.rubric_note)}</div>` : "") +
    (S.info?.pauta_extra ? `<details class="small excepcion" open><summary><b>Excepción de esta evaluación</b></summary><pre>${esc(S.info.pauta_extra)}</pre></details>` : "");
  $("#levels").querySelectorAll(".lvl").forEach((b) => (b.onclick = () => setScore(+b.dataset.v)));
  $("#levels").querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => setItem(+b.dataset.k)));
  const taller = items.length > 1;
  $("#qc-wrap").hidden = !taller;
  $("#comment").placeholder = taller ? "Comentario general para el alumno (opcional)" : "Comentario para el alumno (opcional)";
  if (taller) { $("#qc-label").textContent = items[S.item]?.label || "esta pregunta"; $("#qcomment").value = S.qc[S.item] || ""; }
  $("#base-wrap").hidden = !st?.base_can_add;
  if (st?.base_can_add) { $("#add-base").checked = !!S.addBase; $("#base-val").textContent = fmt(st.base_value); }
  const pp = S.info?.points_possible;
  $("#total").innerHTML = st && items.length ? `Total: <b>${fmt(total())}</b>${pp ? " / " + pp : ""}${st.base_points || S.addBase ? ` <span class="muted">(incluye punto base ${fmt(st.base_points || st.base_value)}${S.addBase ? ", añadido en la pregunta de código" : ""})</span>` : ""}${S.fr.some((f) => f == null) ? ' · <span class="warn">faltan preguntas</span>' : ""}` : "";
}
function setScore(v, advance = true) {
  if (!S.student?.items.length) return;
  S.fr[S.item] = v; $("#custom").value = "";
  if (advance && S.student.items.length > 1) {
    const next = S.fr.findIndex((f, k) => f == null && k > S.item);
    const any = S.fr.findIndex((f) => f == null);
    if (next >= 0 || any >= 0) return setItem(next >= 0 ? next : any);
  }
  renderGrade();
}

// ---------- IA ----------
function renderAI() {
  const a = S.ai;
  if (!a) { $("#ai").innerHTML = '<span class="muted small">La IA solo recomienda. Tú decides.</span>'; return; }
  if (a.error) { $("#ai").innerHTML = `<div class="bad small">${esc(a.error)}</div>`; return; }
  const items = S.student?.items || [];
  const it = items[S.item];
  const x = a.items.find((y) => y.n === it?.n);
  const yn = (v) => (v === true ? "sí" : v === false ? "no" : "?");
  const summary = items.length > 1 ? `<div class="aisum">${a.items.map((y) => {
    const k = items.findIndex((i) => i.n === y.n);
    return `<button data-k="${k}" class="${k === S.item ? "on" : ""}">P${y.n}: <b>${y.puntaje}</b></button>`; }).join("")}</div>` : "";
  $("#ai").innerHTML = summary + (x ? `<div class="ai-box"><div class="row"><span class="score">${x.puntaje}</span>
      <span class="small">${esc(x.nivel)}<br><span class="muted">confianza ${esc(x.confianza)}</span></span></div>
    <div class="small muted">Resp. correcta: ${yn(x.respuesta_correcta)} · código funciona: ${yn(x.codigo_funciona)} · código correcto: ${yn(x.codigo_correcto)}</div>
    ${x.puntaje < 1 ? (x.error
      ? `<div class="ai-error small"><b>Error detectado:</b> ${esc(x.error)}</div>`
      : '<div class="ai-error none small">La IA no indicó el error concreto: revisa el código antes de decidir.</div>') : ""}
    <p class="small"><b>Razón:</b> ${esc(x.razon)}</p>
    ${x.observaciones_codigo ? `<p class="small"><b>Código:</b> ${esc(x.observaciones_codigo)}</p>` : ""}
    ${x.comentario_sugerido ? `<p class="small"><b>Comentario sugerido:</b> ${esc(x.comentario_sugerido)}</p>` : ""}
    <div class="row"><button id="btn-usescore">Usar ${x.puntaje}</button>${items.length > 1 ? '<button id="btn-useall">Usar todos los puntajes IA</button>' : ""}</div></div>` : "") +
    (a.comentario_general ? `<p class="small"><b>Comentario general sugerido:</b> ${esc(a.comentario_general)}</p>` : "") +
    (a.aviso ? `<p class="small muted">ℹ ${esc(a.aviso)}</p>` : "");
  $("#ai").querySelectorAll(".aisum button").forEach((b) => (b.onclick = () => setItem(+b.dataset.k)));
  $("#btn-usescore")?.addEventListener("click", () => setScore(x.puntaje));
  $("#btn-useall")?.addEventListener("click", () => {
    items.forEach((i, k) => { const y = a.items.find((z) => z.n === i.n); if (y) S.fr[k] = y.puntaje; });
    renderGrade();
  });
}
function buildComment() {
  const a = S.ai, items = S.student?.items || [];
  if (!a?.items) return;
  if (items.length > 1) {  // talleres: cada comentario va en su pregunta; el general, aparte
    items.forEach((it, k) => {
      const y = a.items.find((z) => z.n === it.n);
      const full = (S.fr[k] ?? y?.puntaje) === 1;
      if (y?.comentario_sugerido && !full && !S.qc[k]) S.qc[k] = y.comentario_sugerido;
    });
    if (a.comentario_general && !stripBase($("#comment").value)) $("#comment").value = a.comentario_general;
    $("#comment").value = withBase($("#comment").value);
    renderGrade();
    return;
  }
  const parts = [];
  items.forEach((it, k) => {
    const y = a.items.find((z) => z.n === it.n);
    const full = (S.fr[k] ?? y?.puntaje) === 1;
    if (y?.comentario_sugerido && !full) parts.push(items.length > 1 ? `${it.label}: ${y.comentario_sugerido}` : y.comentario_sugerido);
  });
  if (a.comentario_general) parts.push(a.comentario_general);
  $("#comment").value = withBase(parts.join("\n"));
}

// ---------- acciones ----------
const uid = () => S.students[S.cur]?.user_id;
async function runR() {
  if (!S.student?.items.length) return;
  const who = uid();
  await busy($("#btn-run"), async () => {
    try { S.rr = await post(`/api/eval/${S.info.id}/student/${who}/run_r`, editBody()); } catch (e) { S.rr = { error: e.message }; }
    if (S.rr?.fragments) S.frags = S.rr.fragments;
    if (uid() === who) { renderStudent(); document.querySelector("#student .card:last-child")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
  });
}
async function askAI() {
  if (!S.student?.items.length) return;
  const who = uid();
  $("#ai").innerHTML = '<span class="muted small">Pensando… (ejecuta R y consulta la IA)</span>';
  await busy($("#btn-ai"), async () => {
    let a;
    const code = curCode(), body = editBody();
    try { a = await post(`/api/eval/${S.info.id}/student/${who}/suggest`, body); } catch (e) { a = { error: e.message }; }
    if (uid() !== who) return;
    S.ai = a; S.aiCode = code;
    if (!S.rr || !!S.rr.edited !== isEdited()) S.rr = await post(`/api/eval/${S.info.id}/student/${who}/run_r`, body).catch(() => null);
    if (S.rr?.fragments) S.frags = S.rr.fragments;
    renderStudent(); renderGrade(); renderAI();
  });
}
async function grade() {
  const st = S.student;
  if (!st?.items.length) return;
  const custom = $("#custom").value;
  if (custom !== "") S.fr[S.item] = +custom;
  if (S.fr.some((f) => f == null)) { renderGrade(); return alert("Falta elegir puntaje" + (st.items.length > 1 ? " en: " + st.items.filter((_, k) => S.fr[k] == null).map((i) => i.label).join(", ") : "")); }
  const s = S.students[S.cur], comment = $("#comment").value;
  const detail = st.items.map((it, k) => `${it.label}: ${S.fr[k]} × ${fmt(it.points)} = ${fmt(S.fr[k] * it.points)}`).join("\n");
  const qcs = st.items.map((it, k) => (S.qc[k] || "").trim() ? `  ${it.label}: ${S.qc[k].trim()}` : "").filter(Boolean);
  const msg = `${s.name}\n${detail}\nTotal: ${fmt(total())}${st.base_points ? " (con punto base)" : S.addBase ? ` (con punto base ${fmt(st.base_value)} añadido en la pregunta de código)` : ""}\n\nComentario: ${comment || "(ninguno)"}${qcs.length ? "\nComentarios por pregunta:\n" + qcs.join("\n") : ""}\n\n${dryRun() ? "MODO PRUEBA: no se enviará a Canvas." : "⚠ ENVÍO REAL: se subirá a Canvas."}`;
  if (!confirm(msg)) return;
  await busy($("#btn-grade"), async () => {
    const r = await post(`/api/eval/${S.info.id}/student/${s.user_id}/grade`, { fractions: S.fr, comment, dry_run: dryRun(), item_comments: S.qc, add_base: !!S.addBase });
    $("#grade-msg").innerHTML = r.dry_run ? '<span class="warn">Registrado en modo prueba (no enviado).</span>'
      : `<span class="ok">Enviado. Nota en Canvas: ${fmt(r.new_score)}</span>`;
    s.app = { dry_run: r.dry_run }; if (!r.dry_run) { s.status = "revisado"; s.score = r.new_score; }
    renderList();
    setTimeout(() => next(1, true), 700);
  });
}
function next(d, pendingOnly = false) {
  if (!S.students.length) return;
  let i = S.cur;
  for (let n = 0; n < S.students.length; n++) {
    i = (i + d + S.students.length) % S.students.length;
    const st = S.students[i].status;
    if (!visible(S.students[i])) continue;
    if (pendingOnly ? st === "pendiente" && !S.students[i].app : st !== "no_encontrado") return select(i);
  }
}

// ---------- recursos ----------
async function openRes() {
  if (!S.info) return alert("Primero carga una evaluación");
  $("#res-files").innerHTML = S.info.files.map((f) => `<li>${esc(f)}</li>`).join("") || "<li class='muted'>ninguna</li>";
  $("#res-solution").value = S.info.solution; $("#res-notes").value = S.info.notes;
  $("#res-out").classList.add("hidden");
  $("#dlg-res").showModal();
}
async function saveRes() {
  await post(`/api/eval/${S.info.id}/resources`, { solution: $("#res-solution").value, notes: $("#res-notes").value });
  S.info.solution = $("#res-solution").value; S.info.notes = $("#res-notes").value;
}

// ---------- eventos ----------
$("#btn-load").onclick = () => busy($("#btn-load"), () => load(false));
$("#btn-refresh").onclick = () => busy($("#btn-refresh"), () => load(true));
$("#btn-run").onclick = runR;
$("#btn-ai-all").onclick = () => startBatch().catch((e) => alert(e.message));
$("#stats-close").onclick = () => $("#dlg-stats").close();
$("#add-base").onchange = () => {
  S.addBase = $("#add-base").checked;
  $("#comment").value = withBase($("#comment").value);
  renderGrade();
};
$("#qcomment").oninput = () => {
  S.qc[S.item] = $("#qcomment").value;
  const tab = document.querySelector(`#levels .tabs button[data-k="${S.item}"]`);
  if (tab) tab.firstChild.textContent = (S.student.items[S.item].label) + (S.qc[S.item].trim() ? " 💬" : "");
};
$("#btn-ai").onclick = askAI;
$("#btn-grade").onclick = grade;
$("#btn-comment").onclick = buildComment;
$("#custom").oninput = () => { const v = $("#custom").value; if (v !== "" && +v >= 0 && +v <= 1) { S.fr[S.item] = +v; renderGrade(); } };
$("#btn-res").onclick = openRes;
$("#res-close").onclick = () => $("#dlg-res").close();
$("#res-save").onclick = () => busy($("#res-save"), async () => { await saveRes(); $("#dlg-res").close(); });
$("#res-run").onclick = () => busy($("#res-run"), async () => {
  await saveRes();
  const r = await post(`/api/eval/${S.info.id}/run_solution`);
  $("#res-out").classList.remove("hidden");
  $("#res-out").textContent = r.error || (r.stdout + (r.stderr ? "\n" + r.stderr : ""));
});
$("#res-upload").onchange = (e) => busy($("#res-save"), async () => {
  const f = e.target.files[0]; if (!f) return;
  const fd = new FormData(); fd.append("file", f);
  const r = await fetch(`/api/eval/${S.info.id}/files`, { method: "POST", body: fd }).then((x) => x.json());
  if (r.detail) throw new Error(r.detail);
  S.info.files = r.files;
  $("#res-files").innerHTML = r.files.map((x) => `<li>${esc(x)}</li>`).join("");
});

$("#live").onchange = renderMode;
$("#search").oninput = () => { S.q = fold($("#search").value.trim()); if (S.students.length) renderList(); };
$("#search").onkeydown = (e) => {  // Enter abre el primer alumno que coincide
  if (e.key !== "Enter") return;
  const i = S.students.findIndex((s) => visible(s) && s.status !== "no_encontrado");
  if (i >= 0) { select(i); $("#search").blur(); }
};
document.addEventListener("keydown", (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (e.key === "Escape" && document.activeElement === $("#search")) { $("#search").value = ""; $("#search").dispatchEvent(new Event("input")); $("#search").blur(); return; }
  if (e.ctrlKey && e.key === "Enter") { e.preventDefault(); grade(); return; }
  if (typing || $("#dlg-res").open || $("#dlg-settings").open || e.ctrlKey || e.metaKey || e.altKey) return;
  const map = { "0": 0, "5": 0.5, "7": 0.7, "1": 1 };
  if (e.key in map) setScore(map[e.key]);
  else if (e.key === "Tab" && S.student?.items.length > 1) { e.preventDefault(); setItem((S.item + (e.shiftKey ? -1 : 1) + S.student.items.length) % S.student.items.length); }
  else if (e.key === "/") { e.preventDefault(); $("#search").focus(); $("#search").select(); }
  else if (e.key === "j") next(1);
  else if (e.key === "k") next(-1);
  else if (e.key === "r") runR();
  else if (e.key === "e") { e.preventDefault(); openEditor(isTaller() && S.student?.items[S.item] && fragmentOf(S.student.items[S.item]) ? S.item : "full"); }
  else if (e.key === "i") askAI();
  else if (e.key === "c") buildComment();
});

$("#btn-settings").onclick = () => openSettings().catch((e) => alert(e.message));
$("#set-close").onclick = () => $("#dlg-settings").close();
$("#set-AI_PROVIDER").onchange = showProvider;
$("#set-GEMINI_MODEL_PICK").onchange = () => { syncGeminiModel(); if ($("#set-GEMINI_MODEL_PICK").value === "__otro") $("#set-GEMINI_MODEL").focus(); };
$("#set-test").onclick = () => busy($("#set-test"), async () => showTest(await post("/api/settings/test", settingsValues())));
$("#set-save").onclick = () => busy($("#set-save"), saveSettings);
document.querySelectorAll("[data-help]").forEach((b) => (b.onclick = () => {
  const el = $("#" + b.dataset.help); el.hidden = !el.hidden; b.setAttribute("aria-expanded", String(!el.hidden));
}));
document.querySelectorAll("[data-eye]").forEach((b) => (b.onclick = () => {
  const el = $("#" + b.dataset.eye); el.type = el.type === "password" ? "text" : "password";
}));

init().catch((e) => ($("#list").innerHTML = `<p class="bad">${esc(e.message)}</p>`));
