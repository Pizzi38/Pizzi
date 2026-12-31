// whatsapp.js — Construye el texto listo para copiar y pegar en WhatsApp.
// Cada producto de la cotización es un bloque INDEPENDIENTE: su propio
// contado (USD y ARS) y su propia financiación (propia y/o tarjeta, ambas
// opcionales e independientes entre sí). Nunca se suma un total combinado
// entre productos. El texto no incluye nombre del negocio, dólar usado, ni
// las tasas de financiación (solo el valor final de cada cuota).

import { calcCuotaPropia, calcCuotaTarjeta, formatARS, formatUSD, formatMoneyExact } from "./finance.js";
import { formatDateAR } from "./rules.js";

/**
 * @param {object[]} items  Bloques de la cotización.
 * @param {string} items[].name
 * @param {string} [items[].variant]
 * @param {number} items[].qty
 * @param {number} items[].contadoUsdTotal   (costo+recargo) por unidad, ya x qty
 * @param {number} items[].contadoArsTotal   contadoUsdTotal * dólar, ya redondeado
 * @param {boolean} items[].includeOwn
 * @param {boolean} items[].includeCard
 * @param {number} [items[].capitalArs]     capital a financiar (contado - anticipo); si falta, = contado
 * @param {{value:number, currency:"ARS"|"USD"}|null} [items[].anticipo]  anticipo (sobre el total de la línea)
 * @param {number} [items[].ownTem]
 * @param {number[]} [items[].ownInstallments]
 * @param {number} [items[].cardRate6]
 * @param {number} [items[].cardRate12]
 * @param {number[]} [items[].cardInstallments]
 * @param {{firstDueDate?:string}} [options]  vencimiento 1ª cuota ("AAAA-MM-DD"), una sola vez al final
 * @returns {string}
 */
function buildWhatsAppMessage(items, options = {}) {
  const lines = [];
  const SEPARATOR = "────────";

  lines.push("Cotización válida solo por hoy");

  let anyOwn = false;
  items.forEach((item, idx) => {
    lines.push("");
    if (idx > 0) {
      lines.push(SEPARATOR);
      lines.push("");
    }
    const qtyPrefix = item.qty > 1 ? `${item.qty}x ` : "";
    const title = [item.name, item.variant].filter(Boolean).join(" · ");
    lines.push(`📱 *${qtyPrefix}${title}*`);
    lines.push("");
    lines.push(`💵 Contado: ${formatUSD(item.contadoUsdTotal)}`);
    lines.push(`💵 En pesos: ${formatARS(item.contadoArsTotal)}`);

    if (item.includeOwn && item.ownInstallments?.length) {
      anyOwn = true;
      lines.push("");
      lines.push("*Financiación propia*");
      if (item.anticipo) {
        lines.push(`Anticipo: ${formatMoneyExact(item.anticipo.value, item.anticipo.currency)}`);
      }
      lines.push("");
      const capital = item.capitalArs ?? item.contadoArsTotal;
      const sorted = [...item.ownInstallments].sort((a, b) => a - b);
      for (const n of sorted) {
        const cuota = calcCuotaPropia(capital, item.ownTem, n);
        lines.push(`▫️ ${n} cuotas de ${formatARS(cuota)}`);
      }
    }

    // Tarjeta: hoy oculta en la app (includeCard siempre false), el cálculo se conserva.
    if (item.includeCard && item.cardInstallments?.length) {
      lines.push("");
      lines.push("*Financiación con tarjeta*");
      lines.push("");
      const sorted = [...item.cardInstallments].sort((a, b) => a - b);
      for (const n of sorted) {
        const rate = n === 6 ? item.cardRate6 : n === 12 ? item.cardRate12 : 0;
        const { cuota } = calcCuotaTarjeta(item.contadoArsTotal, rate, n);
        lines.push(`▫️ ${n} cuotas de ${formatARS(cuota)}`);
      }
    }
  });

  if (anyOwn && options.firstDueDate) {
    lines.push("");
    lines.push(`Vencimiento 1ª cuota: ${formatDateAR(options.firstDueDate)}`);
  }

  return lines.join("\n");
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    // Fallback para navegadores/contextos sin permiso de Clipboard API
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (err2) {
      return false;
    }
  }
}

export { buildWhatsAppMessage, copyToClipboard };
