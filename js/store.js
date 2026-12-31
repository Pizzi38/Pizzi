// store.js — Estado central de la app. Junta la capa de almacenamiento (db.js)
// con valores por defecto y expone una API simple para el resto de la app.
// Mantiene DELIBERADAMENTE separadas la configuración de financiación propia
// y la de tarjeta: nunca comparten estructura ni se pisan entre sí.

import * as db from "./db.js";
import { MIN_TEM, temError, parseNumberOrNull } from "./rules.js";
import { buildPricePlan } from "./prices.js";

const STORE_SCHEMA_VERSION = 2;

const OWN_INSTALLMENT_OPTIONS = [3, 6, 9, 12, 18];
const CARD_INSTALLMENT_OPTIONS = [6, 12];

const DEFAULT_OWN_FINANCING = {
  tem: MIN_TEM, // TEM % por defecto (valor de fábrica = mínimo permitido)
  selectedInstallments: [3, 6, 12], // cuotas activas para ofrecer
  savedRates: [], // [{id, name, tem}]
};

const DEFAULT_CARD_FINANCING = {
  rate6: 57, // % — valor inicial pedido
  rate12: 91, // % — valor inicial pedido
  selectedInstallments: [6, 12],
  savedConfigs: [], // [{id, name, rate6, rate12}]
};

const DEFAULT_DOLLAR = {
  rate: 0, // cotización del dólar predeterminada, precargada al cotizar
};

const DEFAULT_META = {
  businessName: "iPoint Carcarañá",
};

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ----------------------------- CARGA INICIAL ----------------------------- */

async function loadState() {
  const [products, ownFinancing, cardFinancing, dollar, meta] = await Promise.all([
    db.getAllProducts(),
    db.getConfig("ownFinancing", DEFAULT_OWN_FINANCING),
    db.getConfig("cardFinancing", DEFAULT_CARD_FINANCING),
    db.getConfig("dollar", DEFAULT_DOLLAR),
    db.getConfig("meta", DEFAULT_META),
  ]);

  // Migración suave: asegura que existan todos los campos esperados.
  const own = { ...DEFAULT_OWN_FINANCING, ...ownFinancing };

  // TEM mínima: un valor guardado menor a MIN_TEM (p. ej. el 5 de fábrica viejo)
  // se sube al mínimo y se persiste ya corregido, así el aviso sale una sola vez.
  let temMigratedFrom = null;
  const storedTem = parseNumberOrNull(own.tem);
  if (storedTem === null || storedTem < MIN_TEM) {
    if (storedTem !== null) temMigratedFrom = storedTem;
    own.tem = MIN_TEM;
    await db.setConfig("ownFinancing", own);
  } else {
    own.tem = storedTem;
  }
  const card = { ...DEFAULT_CARD_FINANCING, ...cardFinancing };
  const dollarCfg = { ...DEFAULT_DOLLAR, ...dollar };

  // Migración de productos viejos (esquema con "price" en pesos, sin costo/recargo
  // en USD): quedan con costo/recargo en 0 hasta que se editen a mano.
  return {
    products: normalizeProducts(products),
    temMigratedFrom,
    ownFinancing: own,
    cardFinancing: card,
    dollar: dollarCfg,
    meta: { ...DEFAULT_META, ...meta },
  };
}

function normalizeProducts(products) {
  return products
    .map((p) => ({
      ...p,
      costUsd: Number.isFinite(p.costUsd) ? p.costUsd : 0,
      markupUsd: Number.isFinite(p.markupUsd) ? p.markupUsd : 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

async function loadProducts() {
  return normalizeProducts(await db.getAllProducts());
}

/* ----------------------------- PRODUCTOS ----------------------------- */

function newProduct(data) {
  return {
    id: uid(),
    name: data.name?.trim() || "",
    variant: data.variant?.trim() || "",
    costUsd: Math.max(0, Number(data.costUsd) || 0),
    markupUsd: Math.max(0, Number(data.markupUsd) || 0),
    active: data.active !== undefined ? !!data.active : true,
  };
}

async function saveProduct(data) {
  const product = data.id ? { ...data } : newProduct(data);
  if (data.id) {
    // normalizar campos al editar
    product.costUsd = Math.max(0, Number(product.costUsd) || 0);
    product.markupUsd = Math.max(0, Number(product.markupUsd) || 0);
    product.active = !!product.active;
  }
  await db.saveProduct(product);
  return product;
}

async function deleteProduct(id) {
  await db.deleteProduct(id);
}

/* ----------------------------- FINANCIACIÓN PROPIA ----------------------------- */

async function setOwnTEM(tem) {
  const value = parseNumberOrNull(tem);
  const err = temError(value);
  if (err) throw new Error(err);
  const current = await db.getConfig("ownFinancing", DEFAULT_OWN_FINANCING);
  const updated = { ...DEFAULT_OWN_FINANCING, ...current, tem: value };
  await db.setConfig("ownFinancing", updated);
  return updated;
}

async function setOwnSelectedInstallments(list) {
  const current = await db.getConfig("ownFinancing", DEFAULT_OWN_FINANCING);
  const updated = { ...DEFAULT_OWN_FINANCING, ...current, selectedInstallments: list };
  await db.setConfig("ownFinancing", updated);
  return updated;
}

async function saveOwnRate(name, tem) {
  const value = parseNumberOrNull(tem);
  const err = temError(value);
  if (err) throw new Error(err);
  const current = await db.getConfig("ownFinancing", DEFAULT_OWN_FINANCING);
  const savedRates = [...(current.savedRates || [])];
  savedRates.push({ id: uid(), name: name.trim(), tem: value });
  const updated = { ...DEFAULT_OWN_FINANCING, ...current, savedRates };
  await db.setConfig("ownFinancing", updated);
  return updated;
}

async function deleteOwnRate(id) {
  const current = await db.getConfig("ownFinancing", DEFAULT_OWN_FINANCING);
  const savedRates = (current.savedRates || []).filter((r) => r.id !== id);
  const updated = { ...DEFAULT_OWN_FINANCING, ...current, savedRates };
  await db.setConfig("ownFinancing", updated);
  return updated;
}

/* ----------------------------- FINANCIACIÓN CON TARJETA ----------------------------- */

async function setCardRates(rate6, rate12) {
  const current = await db.getConfig("cardFinancing", DEFAULT_CARD_FINANCING);
  const updated = {
    ...DEFAULT_CARD_FINANCING,
    ...current,
    rate6: Math.max(0, Number(rate6) || 0),
    rate12: Math.max(0, Number(rate12) || 0),
  };
  await db.setConfig("cardFinancing", updated);
  return updated;
}

async function setCardSelectedInstallments(list) {
  const current = await db.getConfig("cardFinancing", DEFAULT_CARD_FINANCING);
  const updated = { ...DEFAULT_CARD_FINANCING, ...current, selectedInstallments: list };
  await db.setConfig("cardFinancing", updated);
  return updated;
}

async function saveCardConfig(name, rate6, rate12) {
  const current = await db.getConfig("cardFinancing", DEFAULT_CARD_FINANCING);
  const savedConfigs = [...(current.savedConfigs || [])];
  savedConfigs.push({
    id: uid(),
    name: name.trim(),
    rate6: Math.max(0, Number(rate6) || 0),
    rate12: Math.max(0, Number(rate12) || 0),
  });
  const updated = { ...DEFAULT_CARD_FINANCING, ...current, savedConfigs };
  await db.setConfig("cardFinancing", updated);
  return updated;
}

async function deleteCardConfig(id) {
  const current = await db.getConfig("cardFinancing", DEFAULT_CARD_FINANCING);
  const savedConfigs = (current.savedConfigs || []).filter((c) => c.id !== id);
  const updated = { ...DEFAULT_CARD_FINANCING, ...current, savedConfigs };
  await db.setConfig("cardFinancing", updated);
  return updated;
}

/* ----------------------------- DÓLAR ----------------------------- */

async function setDollarRate(rate) {
  const current = await db.getConfig("dollar", DEFAULT_DOLLAR);
  const updated = { ...DEFAULT_DOLLAR, ...current, rate: Math.max(0, Number(rate) || 0) };
  await db.setConfig("dollar", updated);
  return updated;
}

/* ----------------------------- ACTUALIZAR PRECIOS ----------------------------- */

/**
 * Aplica un catálogo ya validado en UNA transacción. El plan se recalcula dentro
 * de la transacción con los productos realmente guardados en ese instante.
 * No toca tasas, dólar ni ajustes.
 */
async function applyPriceUpdate(validatedFile) {
  const result = await db.updateProductsAtomic((existing) => buildPricePlan(existing, validatedFile, uid));
  return result;
}

/* ----------------------------- BACKUP: EXPORTAR / IMPORTAR ----------------------------- */

async function exportData() {
  const { temMigratedFrom, ...state } = await loadState(); // el aviso de migración no es un dato
  return {
    appId: "ipoint-carcarana-cotizador",
    version: STORE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: state,
  };
}

async function importData(json) {
  if (!json || !json.data) throw new Error("Archivo de backup inválido.");
  const { products, ownFinancing, cardFinancing, dollar, meta } = json.data;

  await db.clearProducts();
  if (Array.isArray(products) && products.length) {
    await db.bulkPutProducts(products);
  }
  if (ownFinancing) await db.setConfig("ownFinancing", { ...DEFAULT_OWN_FINANCING, ...ownFinancing });
  if (cardFinancing) await db.setConfig("cardFinancing", { ...DEFAULT_CARD_FINANCING, ...cardFinancing });
  if (dollar) await db.setConfig("dollar", { ...DEFAULT_DOLLAR, ...dollar });
  if (meta) await db.setConfig("meta", { ...DEFAULT_META, ...meta });

  return loadState();
}

export {
  OWN_INSTALLMENT_OPTIONS,
  CARD_INSTALLMENT_OPTIONS,
  loadState,
  saveProduct,
  loadProducts,
  applyPriceUpdate,
  deleteProduct,
  setOwnTEM,
  setOwnSelectedInstallments,
  saveOwnRate,
  deleteOwnRate,
  setCardRates,
  setCardSelectedInstallments,
  saveCardConfig,
  deleteCardConfig,
  setDollarRate,
  exportData,
  importData,
  uid,
};
