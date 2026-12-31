// rules.js — Reglas de negocio puras (sin DOM ni almacenamiento): TEM mínima,
// anticipo y fecha de vencimiento de la primera cuota. Se usan tanto desde la
// interfaz como desde store.js, para que la regla sea una sola.

const MIN_TEM = 5.5;

/** Convierte lo que viene de un <input> en número, o null si está vacío/inválido. */
function parseNumberOrNull(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function formatTemForMessage(n) {
  return n.toLocaleString("es-AR", { maximumFractionDigits: 2 });
}

/** @returns {string|null} motivo del bloqueo, o null si la TEM es válida. */
function temError(tem) {
  if (tem === null || tem === undefined || !Number.isFinite(tem)) {
    return `La TEM está vacía. El mínimo es ${formatTemForMessage(MIN_TEM)}%.`;
  }
  if (tem < MIN_TEM) {
    return `La TEM (${formatTemForMessage(tem)}%) es menor al mínimo de ${formatTemForMessage(MIN_TEM)}%.`;
  }
  return null;
}

/* ----------------------------- ANTICIPO ----------------------------- */

/**
 * Anticipo sobre el total de la línea. Capital a financiar = contado en pesos
 * (ya redondeado) − anticipo en pesos (si es en dólares: anticipo × dólar).
 * @param {{contadoArs:number, dollarRate:number, value:number|null, currency:"ARS"|"USD"}} p
 * @returns {{error:string|null, anticipoArs:number, capitalArs:number, hasAnticipo:boolean}}
 */
function computeAnticipo({ contadoArs, dollarRate, value, currency }) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { error: null, anticipoArs: 0, capitalArs: contadoArs, hasAnticipo: false };
  }
  if (value < 0) {
    return { error: "El anticipo no puede ser negativo.", anticipoArs: 0, capitalArs: contadoArs, hasAnticipo: false };
  }
  if (value === 0) {
    return { error: null, anticipoArs: 0, capitalArs: contadoArs, hasAnticipo: false };
  }
  const anticipoArs = currency === "USD" ? value * (dollarRate || 0) : value;
  if (anticipoArs >= contadoArs) {
    return {
      error: "El anticipo tiene que ser menor al contado en pesos.",
      anticipoArs,
      capitalArs: contadoArs,
      hasAnticipo: true,
    };
  }
  return { error: null, anticipoArs, capitalArs: contadoArs - anticipoArs, hasAnticipo: true };
}

/* ----------------------------- FECHA ----------------------------- */
// Las fechas viajan siempre como texto "AAAA-MM-DD" y se formatean cortando el
// texto: nunca se pasan por Date, así no hay corrimiento de un día por zona horaria.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealISODate(s) {
  const m = ISO_DATE.exec(s || "");
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Hoy según el reloj del teléfono (fecha local), como "AAAA-MM-DD". */
function todayISO(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** "2027-01-15" -> "15/01/2027" (solo manipulación de texto). */
function formatDateAR(iso) {
  const m = ISO_DATE.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** @returns {string|null} motivo del bloqueo, o null si la fecha sirve. */
function dueDateError(iso, today = todayISO()) {
  if (!iso) return "Falta el vencimiento de la primera cuota.";
  if (!isRealISODate(iso)) return "El vencimiento de la primera cuota no es una fecha válida.";
  if (iso < today) return "El vencimiento de la primera cuota no puede ser una fecha pasada.";
  return null;
}

export {
  MIN_TEM,
  parseNumberOrNull,
  temError,
  computeAnticipo,
  isRealISODate,
  todayISO,
  formatDateAR,
  dueDateError,
};
