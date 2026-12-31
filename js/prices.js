// prices.js — Actualización de precios desde un archivo JSON (catálogo completo
// vigente). Todo acá es PURO: validar el archivo, armar el plan de cambios y
// calcular qué productos se escriben. Guardar es responsabilidad de db.js
// (una sola transacción) y confirmar es responsabilidad de la pantalla.

import { roundUSD } from "./finance.js";

const PRICE_APP_ID = "ipoint-carcarana-cotizador";
const PRICE_TYPE = "precios";
const PRICE_VERSION = 1;

function collapse(s) {
  return String(s ?? "").trim().replace(/\s+/g, " ");
}

/** Clave de identidad: nombre + variante, sin mayúsculas ni espacios de más. */
function productKey(name, variant) {
  return collapse(name).toLowerCase() + "\u0001" + collapse(variant).toLowerCase();
}

function isPositiveNumber(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

/**
 * Valida el archivo completo ANTES de tocar nada.
 * @returns {{ok:true, listDate:string, products:object[]}|{ok:false, errors:string[]}}
 */
function validatePriceFile(json) {
  const errors = [];
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return { ok: false, errors: ["El archivo no tiene el formato esperado (se esperaba un objeto JSON)."] };
  }
  if (json.appId !== PRICE_APP_ID) errors.push(`appId incorrecto (se esperaba "${PRICE_APP_ID}").`);
  if (json.type !== PRICE_TYPE) errors.push(`type incorrecto (se esperaba "${PRICE_TYPE}").`);
  if (json.version !== PRICE_VERSION) errors.push(`version no soportada (se esperaba ${PRICE_VERSION}).`);

  const dateOk = typeof json.listDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(json.listDate) && realDate(json.listDate);
  if (!dateOk) errors.push('listDate falta o no es una fecha válida (formato AAAA-MM-DD).');

  if (!Array.isArray(json.products) || json.products.length === 0) {
    errors.push("La lista de productos está vacía o no existe.");
  } else {
    const seen = new Map();
    json.products.forEach((p, idx) => {
      const where = `Producto #${idx + 1}`;
      if (!p || typeof p !== "object") {
        errors.push(`${where}: no es un objeto.`);
        return;
      }
      const label = typeof p.name === "string" && collapse(p.name) ? `${where} (${collapse(p.name)})` : where;
      if (typeof p.name !== "string" || !collapse(p.name)) errors.push(`${where}: falta el nombre.`);
      if (p.variant !== undefined && p.variant !== null && typeof p.variant !== "string") {
        errors.push(`${label}: la variante debe ser texto.`);
      }
      if (!isPositiveNumber(p.costUsd)) errors.push(`${label}: costUsd debe ser un número mayor a 0.`);
      if (!isPositiveNumber(p.markupUsd)) errors.push(`${label}: markupUsd debe ser un número mayor a 0.`);
      if (typeof p.name === "string" && collapse(p.name) && (p.variant == null || typeof p.variant === "string")) {
        const k = productKey(p.name, p.variant);
        if (seen.has(k)) {
          errors.push(`${label}: duplicado (mismo nombre y variante que el producto #${seen.get(k) + 1}).`);
        } else {
          seen.set(k, idx);
        }
      }
    });
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    listDate: json.listDate,
    products: json.products.map((p) => ({
      name: collapse(p.name),
      variant: collapse(p.variant),
      costUsd: p.costUsd,
      markupUsd: p.markupUsd,
    })),
  };
}

function realDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Compara el catálogo del archivo contra los productos guardados.
 * - Existentes: solo cambia el costo; quedan activos; el recargo NO se toca.
 * - Nuevos: se crean con costo y recargo del archivo.
 * - Los que no están en el archivo: se marcan inactivos (no se borran).
 * @param {object[]} existing  productos guardados
 * @param {{listDate:string, products:object[]}} file  salida OK de validatePriceFile
 * @param {() => string} newId  generador de ids (inyectado para poder probar)
 */
function buildPricePlan(existing, file, newId) {
  const fileByKey = new Map(file.products.map((p) => [productKey(p.name, p.variant), p]));
  const matchedKeys = new Set();

  const puts = [];
  const costChanges = [];
  const reactivated = [];
  const removed = [];
  const adds = [];
  const markupWarnings = [];
  const touchedIds = new Set();

  const contadoOf = (p, cost) => roundUSD(cost + (p.markupUsd || 0));
  const label = (p) => [p.name, p.variant].filter(Boolean).join(" ");

  for (const p of existing) {
    const key = productKey(p.name, p.variant);
    const f = fileByKey.get(key);
    if (f) {
      matchedKeys.add(key);
      const oldCost = Number.isFinite(p.costUsd) ? p.costUsd : 0;
      const costChanged = oldCost !== f.costUsd;
      const wasInactive = !p.active;
      if (costChanged || wasInactive) {
        puts.push({ ...p, costUsd: f.costUsd, active: true });
        touchedIds.add(p.id);
      }
      if (costChanged) {
        costChanges.push({
          id: p.id,
          label: label(p),
          oldCost,
          newCost: f.costUsd,
          oldContado: contadoOf(p, oldCost),
          newContado: contadoOf(p, f.costUsd),
        });
      }
      if (wasInactive) reactivated.push({ id: p.id, label: label(p), newCost: f.costUsd });
      const storedMarkup = Number.isFinite(p.markupUsd) ? p.markupUsd : 0;
      if (storedMarkup !== f.markupUsd) {
        markupWarnings.push({ id: p.id, label: label(p), stored: storedMarkup, file: f.markupUsd });
      }
    } else if (p.active) {
      puts.push({ ...p, active: false });
      touchedIds.add(p.id);
      removed.push({ id: p.id, label: label(p) });
    }
  }

  for (const f of file.products) {
    if (matchedKeys.has(productKey(f.name, f.variant))) continue;
    const np = {
      id: newId(),
      name: f.name,
      variant: f.variant,
      costUsd: f.costUsd,
      markupUsd: f.markupUsd,
      active: true,
    };
    puts.push(np);
    adds.push({
      id: np.id,
      label: label(np),
      costUsd: np.costUsd,
      markupUsd: np.markupUsd,
      contado: roundUSD(np.costUsd + np.markupUsd),
    });
  }

  return {
    listDate: file.listDate,
    puts,
    costChanges,
    reactivated,
    removed,
    adds,
    markupWarnings,
    unchanged: existing.filter((p) => !touchedIds.has(p.id)).length,
  };
}

export { PRICE_APP_ID, validatePriceFile, buildPricePlan, productKey };
