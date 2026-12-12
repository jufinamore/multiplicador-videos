const { getStore } = require("@netlify/blobs");

function accessCodesStore() {
  return getStore({
    name: "access-codes",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_BLOBS_TOKEN,
  });
}

// ---------- Códigos de teste (beta) ----------
// Cada código agora tem sua própria data de validade.
// Pra adicionar um novo código individual, é só incluir uma linha no objeto abaixo.
var TRIAL_CODES = {
  "EKMQ0X88C": "2026-08-14T23:59:59-03:00",
  "GZHEYZ7NE": "2026-08-14T23:59:59-03:00",
  "39X3FI61R": "2026-08-14T23:59:59-03:00",
  "745K75BHV": "2026-08-14T23:59:59-03:00",
  "UUSTEPS75": "2026-08-14T23:59:59-03:00",
  "02NER2ZOZ": "2026-08-14T23:59:59-03:00",
  "A5Z44HNNP": "2026-08-14T23:59:59-03:00",
  "HH6W205CL": "2026-08-14T23:59:59-03:00",
  "91H48COU8": "2026-08-14T23:59:59-03:00",
  "RQ90KBU38": "2026-08-14T23:59:59-03:00",
  "FJRFQFMEO": "2026-08-14T23:59:59-03:00",
  "2RCV7B4TM": "2026-08-14T23:59:59-03:00",
  "E3S8KMQCJ": "2026-08-14T23:59:59-03:00",
  "DZ7MR4G3B": "2026-08-14T23:59:59-03:00",
  "TM4ZMSDVT": "2026-08-14T23:59:59-03:00",
  // Código específico — Mateus (retestando após correções de memória/performance)
  "Z0C0EKU4I": "2027-09-10T23:59:59-03:00",
  // Cliente novo — trial 3 dias (compra 24/08)
  "HP3954601835": "2026-08-27T23:59:59-03:00"
};

// Códigos privados de suporte/equipe. Configure apenas na Netlify como
// VMP_PRIVATE_ACCESS_CODES (separados por vírgula); nunca inclua os valores
// no código publicado.
function isValidPrivateAccessCode(code) {
  var privateCodes = (process.env.VMP_PRIVATE_ACCESS_CODES || "")
    .split(",")
    .map(function (value) { return value.trim().toUpperCase(); })
    .filter(Boolean);
  return privateCodes.indexOf(code) !== -1;
}

function isValidTrialCode(code) {
  var expiry = TRIAL_CODES[code];
  if (!expiry) return false;
  return new Date() <= new Date(expiry);
}

// ---------- Códigos Paddle ----------
// IDs de transação do Paddle são minúsculos e sensíveis a maiúsculas
// (txn_...), diferente dos códigos Hotmart (maiúsculos). Por isso a
// canonicalização preserva txn_ em minúsculas e mantém o resto em
// maiúsculas, como sempre foi.
function canonicalizeCode(raw) {
  var code = String(raw || "").trim();
  if (/^txn_/i.test(code)) return code.toLowerCase();
  return code.toUpperCase();
}

function isPaddleTransactionId(code) {
  return /^txn_[0-9a-z]+$/.test(code);
}

var PADDLE_RECHECK_MS = 60 * 60 * 1000; // revalida no Paddle a cada 1h

function paddlePriceIds() {
  var fromList = (process.env.PADDLE_PRICE_IDS || "")
    .split(",")
    .map(function (value) { return value.trim(); })
    .filter(Boolean);
  if (fromList.length) return fromList;
  var fromSingles = [process.env.PADDLE_PRICE_MONTHLY_ID, process.env.PADDLE_PRICE_ANNUAL_ID]
    .map(function (value) { return (value || "").trim(); })
    .filter(Boolean);
  if (fromSingles.length) return fromSingles;
  return ["pri_01m2n50m6khfancc413a5mtkpw", "pri_01m2n556x8h2cxaameae8g2p8r"];
}

function paddleApiBase() {
  return (process.env.PADDLE_API_BASE || "https://api.paddle.com").replace(/\/+$/, "");
}

function paddleHeaders() {
  return {
    "Authorization": "Bearer " + process.env.PADDLE_API_KEY,
    "Paddle-Version": "1",
    "Content-Type": "application/json"
  };
}

function collectPriceIds(transaction) {
  var ids = [];
  var items = (transaction && transaction.items) || [];
  items.forEach(function (item) {
    if (item && item.price && item.price.id) ids.push(item.price.id);
    if (item && item.price_id) ids.push(item.price_id);
  });
  var lineItems = (transaction && transaction.details && transaction.details.line_items) || [];
  lineItems.forEach(function (item) {
    if (item && item.price_id) ids.push(item.price_id);
  });
  return ids;
}

// Retorna { outcome: "valid" | "invalid" | "unavailable", subscriptionId }
async function verifyPaddleTransaction(transactionId) {
  if (!process.env.PADDLE_API_KEY) return { outcome: "unavailable" };
  var txResponse;
  try {
    txResponse = await fetch(paddleApiBase() + "/transactions/" + encodeURIComponent(transactionId), {
      headers: paddleHeaders()
    });
  } catch (e) {
    return { outcome: "unavailable" };
  }
  if (txResponse.status === 404 || txResponse.status === 400) return { outcome: "invalid" };
  if (!txResponse.ok) return { outcome: "unavailable" };
  var txBody;
  try { txBody = await txResponse.json(); } catch (e) { return { outcome: "unavailable" }; }
  var transaction = txBody && txBody.data;
  if (!transaction) return { outcome: "unavailable" };
  if (transaction.status !== "completed" && transaction.status !== "paid") {
    return { outcome: "invalid" };
  }
  var allowedPrices = paddlePriceIds();
  var priceIds = collectPriceIds(transaction);
  var hasAllowedPrice = priceIds.some(function (id) { return allowedPrices.indexOf(id) !== -1; });
  if (!hasAllowedPrice) return { outcome: "invalid" };
  var subscriptionId = transaction.subscription_id || null;
  if (subscriptionId) {
    var subResponse;
    try {
      subResponse = await fetch(paddleApiBase() + "/subscriptions/" + encodeURIComponent(subscriptionId), {
        headers: paddleHeaders()
      });
    } catch (e) {
      return { outcome: "unavailable" };
    }
    if (subResponse.status === 404) return { outcome: "invalid" };
    if (!subResponse.ok) return { outcome: "unavailable" };
    var subBody;
    try { subBody = await subResponse.json(); } catch (e) { return { outcome: "unavailable" }; }
    var subscription = subBody && subBody.data;
    if (!subscription) return { outcome: "unavailable" };
    if (subscription.status !== "active" && subscription.status !== "trialing") {
      return { outcome: "invalid" };
    }
  }
  return { outcome: "valid", subscriptionId: subscriptionId };
}

exports.handler = async function (event) {
  var corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json"
  };
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers: corsHeaders, body: "" };
  }
  var code = "";
  if (event.httpMethod === "GET") {
    code = (event.queryStringParameters && event.queryStringParameters.code) || "";
  } else {
    try {
      var body = JSON.parse(event.body || "{}");
      code = body.code || "";
    } catch (e) {
      code = "";
    }
  }
  code = canonicalizeCode(code);
  if (!code) {
    return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ valid: false, error: "missing code" }) };
  }
  var store = accessCodesStore();
  // 1) Compras Paddle: o código é o ID da transação (txn_...).
  if (isPaddleTransactionId(code)) {
    var existingRaw = await store.get(code);
    var existing = null;
    if (existingRaw) {
      try { existing = JSON.parse(existingRaw); } catch (e) { existing = null; }
    }
    var checkedAt = existing && existing.paddleCheckedAt ? new Date(existing.paddleCheckedAt).getTime() : 0;
    var cacheFresh = existing && existing.provider === "paddle" && existing.status === "active" &&
      checkedAt && (Date.now() - checkedAt) < PADDLE_RECHECK_MS;
    if (cacheFresh) {
      return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ valid: true, plan: "paddle", provider: "paddle" }) };
    }
    var paddleResult = await verifyPaddleTransaction(code);
    if (paddleResult.outcome === "unavailable") {
      return { statusCode: 503, headers: corsHeaders, body: JSON.stringify({ valid: false, error: "provider_unavailable" }) };
    }
    if (paddleResult.outcome !== "valid") {
      if (existingRaw) await store.delete(code);
      return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ valid: false }) };
    }
    var paddleRecord = {
      provider: "paddle",
      plan: "paddle",
      status: "active",
      subscriptionId: paddleResult.subscriptionId || null,
      paddleCheckedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      monthKey: existing && existing.monthKey ? existing.monthKey : null,
      videosThisMonth: existing && typeof existing.videosThisMonth === "number" ? existing.videosThisMonth : 0
    };
    await store.set(code, JSON.stringify(paddleRecord));
    return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ valid: true, plan: "paddle", provider: "paddle" }) };
  }
  // 2) Confere o código privado e os códigos de teste antes do banco de dados.
  if (isValidPrivateAccessCode(code)) {
    return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ valid: true, plan: "private" }) };
  }
  if (isValidTrialCode(code)) {
    return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ valid: true, trial: true, plan: "trial" }) };
  }
  // 3) Confere os códigos de compras reais (Hotmart), guardados no Blobs
  var raw = await store.get(code);
  if (!raw) {
    return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ valid: false }) };
  }
  var record = JSON.parse(raw);
  if (record.plan === "annual" && record.expiresAt) {
    if (new Date() > new Date(record.expiresAt)) {
      await store.delete(code);
      return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ valid: false, reason: "expired" }) };
    }
  }
  return {
    statusCode: 200,
    headers: corsHeaders,
    body: JSON.stringify({ valid: true, plan: record.plan || "unknown" })
  };
};
