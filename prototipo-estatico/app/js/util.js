/* Utilidades generales: formato es-EC, DOM, almacenamiento (IndexedDB). */
"use strict";

const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const MESES_C = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const TODOS_MESES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** $12.480,50 — formato de la cooperativa (punto miles, coma decimales). */
function fmt(n, dec = 2, simbolo = "$") {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const v = Math.abs(n) < 0.005 && dec === 2 ? 0 : n;
  const neg = v < 0;
  const [ent, d] = Math.abs(v).toFixed(dec).split(".");
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (neg ? "-" : "") + simbolo + miles + (d ? "," + d : "");
}
const fmtN = (n, dec = 2) => fmt(n, dec, "");
function fmtPct(x, dec = 1) {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  return (x * 100).toFixed(dec).replace(".", ",") + " %";
}
/** Formato corto para ejes: 1,2 M / 350 mil */
function fmtCorto(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(".", ",") + " M";
  if (a >= 1e3) return Math.round(n / 1e3) + " mil";
  return String(Math.round(n));
}
/** Interpreta "1.234,56", "1,234.56", "(250)", "$ 1 200" o números. */
function parseNumero(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  let s = String(v).trim();
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[$\s USD]/gi, "");
  if (s.endsWith("-")) { neg = !neg; s = s.slice(0, -1); }
  const ic = s.lastIndexOf(","), ip = s.lastIndexOf(".");
  if (ic > -1 && ip > -1) {
    s = ic > ip ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (ic > -1) {
    s = /,\d{1,2}$/.test(s) && (s.match(/,/g) || []).length === 1 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (ip > -1 && (s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, "");
  }
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return 0;
  return neg ? -n : n;
}
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const suma = (arr) => arr.reduce((a, b) => a + (b || 0), 0);

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const $ = (sel, raiz = document) => raiz.querySelector(sel);
const $$ = (sel, raiz = document) => Array.from(raiz.querySelectorAll(sel));
const ico = (nombre, extra = "") => `<i data-lucide="${nombre}" ${extra}></i>`;
function pintarIconos() { if (window.lucide) window.lucide.createIcons(); }
function hoyISO() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function fechaLarga(iso) {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? iso + "T12:00:00" : iso);
  return d.toLocaleDateString("es-EC", { day: "2-digit", month: "short", year: "numeric" });
}
function fechaHora(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("es-EC", { day: "2-digit", month: "short", year: "numeric" }) + " · " + d.toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" });
}
function normalizar(s) { return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim(); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function tamanoArchivo(b) { return b > 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.round(b / 1024) + " KB"; }
function leerArchivoDataURL(f) {
  return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(f); });
}
function leerArchivoBuffer(f) {
  return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsArrayBuffer(f); });
}
function descargar(nombre, contenido, tipo = "application/octet-stream") {
  const blob = contenido instanceof Blob ? contenido : new Blob([contenido], { type: tipo });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function descargarDataURL(nombre, dataUrl) {
  const a = document.createElement("a"); a.href = dataUrl; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
}

/* ---------- Almacenamiento local (IndexedDB con respaldo en localStorage) ---------- */
const Almacen = {
  db: null,
  abrir() {
    return new Promise((ok) => {
      if (!window.indexedDB) return ok(null);
      let listo = false;
      const fin = (db) => { if (listo) return; listo = true; this.db = db; ok(db); };
      // Si el navegador bloquea o demora IndexedDB, se usa localStorage.
      setTimeout(() => fin(null), 2500);
      try {
        const req = indexedDB.open("presupuesto-losandes", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("kv");
        req.onsuccess = () => fin(req.result);
        req.onerror = () => fin(null);
      } catch { fin(null); }
    });
  },
  leer(clave) {
    if (!this.db) { try { return Promise.resolve(JSON.parse(localStorage.getItem("pls:" + clave))); } catch { return Promise.resolve(null); } }
    return new Promise((ok) => {
      const r = this.db.transaction("kv").objectStore("kv").get(clave);
      r.onsuccess = () => ok(r.result ?? null); r.onerror = () => ok(null);
    });
  },
  guardar(clave, valor) {
    if (!this.db) { localStorage.setItem("pls:" + clave, JSON.stringify(valor)); return Promise.resolve(); }
    return new Promise((ok, mal) => {
      const tx = this.db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(valor, clave);
      tx.oncomplete = () => ok(); tx.onerror = () => mal(tx.error);
    });
  },
};
