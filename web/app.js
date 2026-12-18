// Droite — carteira web (modo produção).
// Dois caminhos de chave, nesta ordem:
//   1. Keplr/Leap (extensão): as chaves NUNCA saem da extensão — padrão Cosmos.
//   2. Cofre local: frase-semente criptografada com AES-GCM (chave derivada do
//      PIN via PBKDF2-SHA256, 150.000 iterações). Nada em texto plano.
// As bibliotecas (cosmjs, qrcode) carregam sob demanda — a tela de bloqueio e
// o modo demonstração funcionam mesmo sem o CDN.

const ESM_COSMJS = "https://esm.sh/@cosmjs/stargate@0.32.4";
const ESM_PROTO = "https://esm.sh/@cosmjs/proto-signing@0.32.4";
const ESM_QRCODE = "https://esm.sh/qrcode@1.5.3";

let libs = null; // { StargateClient, SigningStargateClient, GasPrice, DirectSecp256k1HdWallet, QRCode }

async function loadLibs() {
  if (libs) return libs;
  try {
    // pacote local (vendido no site) — funciona offline e sem CDN
    const v = await import("./vendor.js");
    libs = {
      StargateClient: v.StargateClient,
      SigningStargateClient: v.SigningStargateClient,
      GasPrice: v.GasPrice,
      DirectSecp256k1HdWallet: v.DirectSecp256k1HdWallet,
      QRCode: v.QRCode,
    };
  } catch {
    // reserva: CDN (se o navegador bloquear o vendor por algum motivo)
    const [stargate, proto, qrcodeMod] = await Promise.all([
      import(ESM_COSMJS),
      import(ESM_PROTO),
      import(ESM_QRCODE),
    ]);
    libs = {
      StargateClient: stargate.StargateClient,
      SigningStargateClient: stargate.SigningStargateClient,
      GasPrice: stargate.GasPrice,
      DirectSecp256k1HdWallet: proto.DirectSecp256k1HdWallet,
      QRCode: qrcodeMod.default,
    };
  }
  return libs;
}

const DENOM = "udrt";
const SYMBOL = "DRT";
const DECIMALS = 1_000_000;
const PREFIX = "droite";
const COIN_TYPE = 118;
const FEE_DRT = 0.0005; // 200.000 gas × 0,0025 udrt
const AUTOLOCK_MS = 5 * 60 * 1000;

const LS = { rpc: "droite.rpc", vault: "droite.vault" };

const $app = document.getElementById("app");

// Modo demonstração: mostra a experiência completa sem rede nenhuma (dados simulados)
const DEMO_ADDR = "droite1qyqszqgpqyqszqgpqyqszqgpqyqszqgp8xw2ry";
let demo = false;

let rpcUrl = localStorage.getItem(LS.rpc) || "http://localhost:26657";
let wallet = null;          // signer local (sessão desbloqueada) ou Keplr
let address = null;
let client = null;          // StargateClient (leitura)
let signClient = null;      // SigningStargateClient (envio/stake)
let usingKeplr = false;
let tab = "home";
let lockTimer = null;

/* ── utilitários ─────────────────────────── */

const fmt = (udrt) => (Number(udrt) / DECIMALS).toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 6 }) + " " + SYMBOL;
const short = (a) => a ? a.slice(0, 10) + "…" + a.slice(-6) : "";
const b64 = { enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))), dec: (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) };

function toast(msg, ms = 2600) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

function h(html) {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d.firstElementChild;
}

/* ── cofre: AES-GCM + PBKDF2(PIN) ────────── */

async function deriveKey(pin, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 150_000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function vaultSave(mnemonic, pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pin, salt);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(mnemonic));
  localStorage.setItem(LS.vault, JSON.stringify({ v: 1, salt: b64.enc(salt), iv: b64.enc(iv), ct: b64.enc(ct) }));
}

async function vaultOpen(pin) {
  const raw = JSON.parse(localStorage.getItem(LS.vault));
  const key = await deriveKey(pin, b64.dec(raw.salt));
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64.dec(raw.iv) },
    key,
    b64.dec(raw.ct)
  );
  return new TextDecoder().decode(pt);
}

/* ── bloqueio automático (estilo banco) ──── */

function armAutoLock() {
  clearTimeout(lockTimer);
  lockTimer = setTimeout(() => {
    if (wallet) { toast("🔒 Bloqueado por inatividade"); lock(); }
  }, AUTOLOCK_MS);
}
["click", "touchstart", "keydown"].forEach((ev) =>
  document.addEventListener(ev, () => { if (wallet) armAutoLock(); }, { passive: true })
);

function lock() {
  clearTimeout(lockTimer);
  demo = false;
  wallet = null; address = null; signClient = null; usingKeplr = false;
  renderLock();
}

/* ── rede ────────────────────────────────── */

async function connectRead() {
  const { StargateClient } = await loadLibs();
  client = await StargateClient.connect(rpcUrl);
  return client.getChainId();
}

async function connectSignLocal(mnemonic) {
  const { DirectSecp256k1HdWallet, SigningStargateClient, GasPrice } = await loadLibs();
  wallet = await DirectSecp256k1HdWallet.fromMnemonic(mnemonic, { prefix: PREFIX });
  [address] = await wallet.getAccounts();
  signClient = await SigningStargateClient.connectWithSigner(rpcUrl, wallet, {
    gasPrice: GasPrice.fromString("0.0025" + DENOM),
  });
}

async function connectKeplr() {
  await loadLibs();
  const { SigningStargateClient, GasPrice } = libs;
  const keplr = window.keplr || window.leap;
  if (!keplr) { toast("Extensão Keplr/Leap não encontrada"); return; }
  const chainId = await connectRead();
  try {
    await keplr.suggestChainInfo({
      chainId,
      chainName: "Droite",
      rpc: rpcUrl,
      rest: rpcUrl,
      bip44: { coinType: COIN_TYPE },
      bech32Config: {
        bech32PrefixAccAddr: PREFIX,
        bech32PrefixAccPub: PREFIX + "pub",
        bech32PrefixValAddr: PREFIX + "valoper",
        bech32PrefixValPub: PREFIX + "valoperpub",
        bech32PrefixConsAddr: PREFIX + "valcons",
        bech32PrefixConsPub: PREFIX + "valconspub",
      },
      currencies: [{ coinDenom: SYMBOL, coinMinimalDenom: DENOM, coinDecimals: 6 }],
      feeCurrencies: [{ coinDenom: SYMBOL, coinMinimalDenom: DENOM, coinDecimals: 6, gasPriceStep: { low: 0.0025, average: 0.0025, high: 0.004 } }],
      stakeCurrency: { coinDenom: SYMBOL, coinMinimalDenom: DENOM, coinDecimals: 6 },
    });
    await keplr.enable(chainId);
  } catch (e) {
    // chain já registrada na extensão — segue
    try { await keplr.enable(chainId); } catch { toast("Keplr recusou a conexão"); return; }
  }
  const signer = keplr.getOfflineSigner(chainId);
  [address] = await signer.getAccounts();
  wallet = signer;
  usingKeplr = true;
  signClient = await SigningStargateClient.connectWithSigner(rpcUrl, signer, {
    gasPrice: GasPrice.fromString("0.0025" + DENOM),
  });
  render();
  refreshHome();
}

async function getBalance() {
  if (demo) return "12450000000"; // 12.450 DRT (simulado)
  const c = await client.getBalance(address, DENOM);
  return c ? c.amount : "0";
}

async function getTxs() {
  if (demo) {
    return [
      { hash: "DEMO4A91D5FDD577ABAE9490122B6981453F4BBCBA3FF2F5B7B7BF", height: 1024, dir: "in", title: "Recebido", sub: "de droite1x…k9f2", amt: fmt("2500000000") },
      { hash: "DEMO889FA1A6AE2D247FC8BA4061025D7515ED3E061351DF3579BC", height: 987, dir: "out", title: "Enviado", sub: "para droite1m…3rta", amt: fmt("1000000000") },
      { hash: "DEMO1EADE94C47654F9320C50168F3FC2BE03399E19DB209DBCA61C", height: 911, dir: "in", title: "Recebido", sub: "de droite1v…7qpe", amt: fmt("10000000000") },
    ];
  }
  const q1 = await client.searchTx(`transfer.recipient='${address}'`);
  const q2 = await client.searchTx(`message.sender='${address}'`);
  const seen = new Set();
  const all = [...q1, ...q2].filter((t) => {
    if (seen.has(t.hash)) return false;
    seen.add(t.hash);
    return true;
  }).sort((a, b) => b.height - a.height);

  return all.map((t) => {
    let to = "", from = "", amt = "";
    for (const ev of t.events) {
      if (ev.type !== "transfer") continue;
      for (const a of ev.attributes) {
        if (a.key === "recipient") to = a.value;
        if (a.key === "sender") from = a.value;
        if (a.key === "amount") amt = a.value;
      }
    }
    const recebi = to === address;
    const val = amt.replace(/[^0-9]/g, "") || "0";
    return {
      hash: t.hash, height: t.height,
      dir: recebi ? "in" : "out",
      title: recebi ? "Recebido" : "Enviado",
      sub: recebi ? "de " + short(from) : "para " + short(to),
      amt: fmt(val),
      code: t.code,
    };
  });
}

async function getValidators() {
  if (demo) {
    return [
      { addr: "droitevaloper1qyqszqgpqyqszqgpqyqszqgpqyqszqgp8xw2ry", moniker: "val0", tokens: "10000000000000" },
      { addr: "droitevaloper1qgpqyqszqgpqyqszqgpqyqszqgpqyqsz8xw2ryq", moniker: "val1", tokens: "10000000000000" },
      { addr: "droitevaloper1qszqgpqyqszqgpqyqszqgpqyqszqgpqyq8xw2ryq", moniker: "val2", tokens: "10000000000000" },
      { addr: "droitevaloper1qqyqszqgpqyqszqgpqyqszqgpqyqszqgp8xw2ry", moniker: "val3", tokens: "10000000000000" },
    ];
  }
  const q = client.forceGetQueryClient();
  const res = await q.staking.validators("BOND_STATUS_BONDED");
  return res.validators
    .map((v) => ({ addr: v.operatorAddress, moniker: v.description?.moniker || short(v.operatorAddress), tokens: v.tokens }))
    .sort((a, b) => BigInt(b.tokens) - BigInt(a.tokens));
}

/* ── render base ─────────────────────────── */

function render() {
  $app.innerHTML = "";
  if (!wallet) { renderLock(); return; }
  $app.appendChild(h(`<div class="screen" id="screen"></div>`));
  const s = document.getElementById("screen");
  if (tab === "home") renderHome(s);
  else if (tab === "send") renderSend(s);
  else if (tab === "receive") renderReceive(s);
  else if (tab === "history") renderHistory(s);
  else if (tab === "stake") renderStake(s);
  else if (tab === "settings") renderSettings(s);
  s.insertAdjacentHTML("beforeend", tabbarHTML());
  bindTabbar();
  armAutoLock();
}

const tabbarHTML = () => `
  <div class="tabbar">
    <button data-t="home" class="${tab === "home" ? "on" : ""}"><span>🏠</span>Início</button>
    <button data-t="send" class="${tab === "send" ? "on" : ""}"><span>↑</span>Enviar</button>
    <button data-t="receive" class="${tab === "receive" ? "on" : ""}"><span>↓</span>Receber</button>
    <button data-t="history" class="${tab === "history" ? "on" : ""}"><span>📄</span>Extrato</button>
    <button data-t="stake" class="${tab === "stake" ? "on" : ""}"><span>🔒</span>Stake</button>
  </div>`;

function bindTabbar() {
  document.querySelectorAll(".tabbar button").forEach((b) => {
    b.onclick = () => { tab = b.dataset.t; render(); };
  });
}

const topbarHTML = () => `
  <div class="topbar">
    <div class="net">${demo ? "🧪 DEMO · dados simulados" : "Droite · <b>●</b> " + rpcUrl.replace(/^https?:\/\//, "")}${usingKeplr ? " · Keplr" : ""}</div>
    <button class="gear" id="gear">⚙</button>
  </div>`;

/* ── tela de bloqueio ────────────────────── */

function renderLock() {
  const hasVault = !!localStorage.getItem(LS.vault);
  const hasKeplr = !!(window.keplr || window.leap);

  $app.innerHTML = `
    <div class="screen">
      <img class="logo" src="icon.svg" alt="Droite"/>
      <h1>Droite</h1>
      <p class="sub">Carteira da moeda DRT</p>
      ${hasKeplr ? `<button class="btn" id="bKeplr">Conectar com ${window.leap && !window.keplr ? "Leap" : "Keplr"}</button>` : ""}
      ${hasVault ? `<button class="btn ${hasKeplr ? "ghost" : ""}" id="bUnlock">Abrir cofre com PIN</button>` : ""}
      ${hasKeplr ? "" : `<button class="btn" id="bCreate">Criar nova carteira</button><button class="btn ghost" id="bImport">Importar frase-semente</button>`}
      <span class="link" id="bDemo">👀 Ver demonstração (sem rede)</span>
      <span class="link" id="bRpc">Servidor RPC: ${rpcUrl} (alterar)</span>
    </div>`;

  if (hasKeplr) document.getElementById("bKeplr").onclick = () => connectKeplr();
  if (hasVault) document.getElementById("bUnlock").onclick = () => pinPad("Digite o PIN do cofre");
  if (!hasKeplr) {
    document.getElementById("bCreate").onclick = () => createWallet();
    document.getElementById("bImport").onclick = () => importWallet();
  }
  document.getElementById("bDemo").onclick = () => enterDemo();
  document.getElementById("bRpc").onclick = () => changeRpc();
}

function enterDemo() {
  demo = true;
  wallet = { demo: true };
  address = DEMO_ADDR;
  tab = "home";
  render();
  toast("🧪 Modo demonstração — dados simulados, nada é enviado");
}

function pinPad(msg = "Digite o PIN") {
  let code = "";
  $app.innerHTML = `
    <div class="screen">
      <img class="logo" src="icon.svg" alt=""/>
      <h1>${msg}</h1>
      <div class="dots" id="dots">${"<i></i>".repeat(4)}</div>
      <div class="pad" id="pad"></div>
      <span class="link" id="bForget">Esqueci o PIN (reimportar carteira)</span>
    </div>`;

  const dots = [...document.querySelectorAll("#dots i")];
  const draw = () => dots.forEach((d, i) => d.classList.toggle("on", i < code.length));

  const keys = ["1","2","3","4","5","6","7","8","9","⌫","0","✓"];
  const pad = document.getElementById("pad");
  keys.forEach((k) => {
    const b = h(`<button>${k}</button>`);
    b.onclick = async () => {
      if (k === "⌫") code = code.slice(0, -1);
      else if (k === "✓") { await unlockWithPin(code); return; }
      else if (code.length < 4) code += k;
      draw();
      if (code.length === 4) await unlockWithPin(code);
    };
    pad.appendChild(b);
  });

  document.getElementById("bForget").onclick = () => {
    localStorage.removeItem(LS.vault);
    importWallet();
  };
}

async function unlockWithPin(code) {
  try {
    const mnemonic = await vaultOpen(code);
    await connectSignLocal(mnemonic);
    render();
    refreshHome();
  } catch {
    toast("PIN errado");
    pinPad("PIN errado — tente de novo");
  }
}

async function createWallet() {
  const { DirectSecp256k1HdWallet } = await loadLibs();
  const w = await DirectSecp256k1HdWallet.generate(24);
  const { mnemonic } = w;
  $app.innerHTML = `
    <div class="screen">
      <h1>Anote sua frase-semente</h1>
      <p class="sub">Ela é a única forma de recuperar a carteira. Guarde em papel, sem foto, sem nuvem.</p>
      <textarea readonly id="seedTxt">${mnemonic}</textarea>
      <button class="btn" id="bCopy">Copiar frase</button>
      <button class="btn ghost" id="bOk">Anotei — proteger com PIN</button>
    </div>`;
  document.getElementById("bCopy").onclick = async () => {
    await navigator.clipboard.writeText(mnemonic); toast("Frase copiada");
  };
  document.getElementById("bOk").onclick = () => setupPin(mnemonic);
}

function importWallet() {
  $app.innerHTML = `
    <div class="screen">
      <h1>Importar carteira</h1>
      <p class="sub">Cole sua frase-semente (12 ou 24 palavras)</p>
      <textarea id="seedIn" placeholder="palavra1 palavra2 …"></textarea>
      <button class="btn" id="bGo">Proteger com PIN</button>
      <span class="link" id="bBack">Voltar</span>
    </div>`;
  document.getElementById("bBack").onclick = () => renderLock();
  document.getElementById("bGo").onclick = () => {
    const m = document.getElementById("seedIn").value.trim().toLowerCase().replace(/\s+/g, " ");
    if (m.split(" ").length < 12) { toast("Frase muito curta"); return; }
    setupPin(m);
  };
}

async function setupPin(mnemonic) {
  let first = null;
  let code = "";
  $app.innerHTML = `
    <div class="screen">
      <img class="logo" src="icon.svg" alt=""/>
      <h1 id="pinMsg">Crie um PIN (4 dígitos)</h1>
      <p class="sub">Ele cifra a frase-semente no cofre do aparelho (AES-GCM)</p>
      <div class="dots" id="dots">${"<i></i>".repeat(4)}</div>
      <div class="pad" id="pad"></div>
    </div>`;
  const dots = [...document.querySelectorAll("#dots i")];
  const draw = () => dots.forEach((d, i) => d.classList.toggle("on", i < code.length));
  const keys = ["1","2","3","4","5","6","7","8","9","⌫","0","✓"];
  keys.forEach((k) => {
    const b = h(`<button>${k}</button>`);
    b.onclick = async () => {
      if (k === "⌫") code = code.slice(0, -1);
      else if (k === "✓") return;
      else if (code.length < 4) code += k;
      draw();
      if (code.length === 4) {
        if (!first) { first = code; code = ""; document.getElementById("pinMsg").textContent = "Confirme o PIN"; draw(); }
        else if (first === code) {
          await vaultSave(mnemonic, code);
          await connectSignLocal(mnemonic);
          render();
          refreshHome();
        } else {
          toast("PINs diferentes — recomeçando");
          first = null; code = "";
          document.getElementById("pinMsg").textContent = "Crie um PIN (4 dígitos)";
          draw();
        }
      }
    };
    document.getElementById("pad").appendChild(b);
  });
}

function changeRpc() {
  $app.innerHTML = `
    <div class="screen">
      <h1>Servidor RPC</h1>
      <p class="sub">Endereço CometBFT da rede Droite (porta 26657)</p>
      <div class="field"><input id="rpcIn" value="${rpcUrl}"/></div>
      <button class="btn" id="bSave">Salvar</button>
      <span class="link" id="bBack">Voltar</span>
    </div>`;
  document.getElementById("bBack").onclick = () => renderLock();
  document.getElementById("bSave").onclick = () => {
    rpcUrl = document.getElementById("rpcIn").value.trim().replace(/\/$/, "");
    localStorage.setItem(LS.rpc, rpcUrl);
    renderLock();
  };
}

/* ── telas autenticadas ──────────────────── */

async function renderHome(s) {
  s.innerHTML = topbarHTML() + `
    <div class="balance-card">
      <div class="label">Saldo disponível</div>
      <div class="value" id="bal">carregando…</div>
      <div class="addr" id="addrCard">${short(address)}</div>
    </div>
    <div class="quick">
      <button id="qSend"><span>↑</span>Enviar</button>
      <button id="qRecv"><span>↓</span>Receber</button>
      <button id="qHist"><span>📄</span>Extrato</button>
      <button id="qStake"><span>🔒</span>Stake</button>
    </div>
    <div class="section-title">Últimos movimentos</div>
    <div class="list" id="recent"><div class="empty">carregando…</div></div>`;
  document.getElementById("gear").onclick = () => { tab = "settings"; render(); };
  document.getElementById("qSend").onclick = () => { tab = "send"; render(); };
  document.getElementById("qRecv").onclick = () => { tab = "receive"; render(); };
  document.getElementById("qHist").onclick = () => { tab = "history"; render(); };
  document.getElementById("qStake").onclick = () => { tab = "stake"; render(); };
  document.getElementById("addrCard").onclick = async () => {
    await navigator.clipboard.writeText(address); toast("Endereço copiado");
  };
}

async function refreshHome() {
  try {
    const bal = await getBalance();
    const el = document.getElementById("bal");
    if (el) el.textContent = fmt(bal);
    const rec = document.getElementById("recent");
    if (rec) {
      const txs = (await getTxs()).slice(0, 3);
      rec.innerHTML = txs.length ? "" : `<div class="empty">Nenhum movimento ainda</div>`;
      txs.forEach((t) => rec.appendChild(txItem(t)));
    }
  } catch (e) {
    toast("Falou com o servidor: " + e.message.slice(0, 60));
  }
}

function txItem(t) {
  const d = h(`
    <div class="item">
      <div><div class="t">${t.title} ${t.code ? "⚠" : ""}</div><div class="s">${t.sub} · bloco ${t.height}</div></div>
      <div class="amt ${t.dir}">${t.dir === "in" ? "+" : "−"}${t.amt}</div>
    </div>`);
  d.onclick = () => { navigator.clipboard.writeText(t.hash); toast("Hash copiado"); };
  return d;
}

async function renderHistory(s) {
  s.innerHTML = topbarHTML() + `<div class="section-title">Extrato</div><div class="list" id="hist"><div class="empty">carregando…</div></div>`;
  document.getElementById("gear").onclick = () => { tab = "settings"; render(); };
  try {
    const txs = await getTxs();
    const el = document.getElementById("hist");
    el.innerHTML = txs.length ? "" : `<div class="empty">Nenhum movimento ainda</div>`;
    txs.forEach((t) => el.appendChild(txItem(t)));
  } catch (e) { toast("Falha no extrato: " + e.message.slice(0, 60)); }
}

function renderReceive(s) {
  s.innerHTML = topbarHTML() + `
    <h1 style="margin-bottom:4px">Receber DRT</h1>
    <p class="sub">Mostre o código ou envie seu endereço</p>
    <div class="qrbox" id="qr"></div>
    <div class="item"><div class="s" style="font-size:13px">${address}</div></div>
    <button class="btn" id="bCopy">Copiar endereço</button>`;
  document.getElementById("gear").onclick = () => { tab = "settings"; render(); };
  loadLibs().then(({ QRCode }) => QRCode.toCanvas(address, { width: 240, margin: 1 })).then((c) => document.getElementById("qr").appendChild(c)).catch(() => toast("Não consegui carregar o gerador de QR"));
  document.getElementById("bCopy").onclick = async () => { await navigator.clipboard.writeText(address); toast("Endereço copiado"); };
}

function renderSend(s) {
  s.innerHTML = topbarHTML() + `
    <h1 style="margin-bottom:4px">Enviar DRT</h1>
    <p class="sub">Taxa fixa de ${FEE_DRT} ${SYMBOL} por transferência</p>
    <div class="field"><label>Endereço do destinatário (${PREFIX}1…)</label>
      <input id="to" placeholder="droite1…"/></div>
    <div class="field"><label>Quantia em ${SYMBOL}</label>
      <input id="amt" type="number" step="0.000001" min="0" placeholder="0,00"/></div>
    <button class="btn" id="bGo">Revisar envio</button>
    <span class="link" id="bBack">Voltar</span>`;
  document.getElementById("gear").onclick = () => { tab = "settings"; render(); };
  document.getElementById("bBack").onclick = () => { tab = "home"; render(); };
  document.getElementById("bGo").onclick = () => confirmSend();
}

function confirmSend() {
  const to = document.getElementById("to").value.trim();
  const drt = parseFloat(document.getElementById("amt").value);
  if (!/^droite1[a-z0-9]{38,}$/.test(to)) { toast("Endereço inválido"); return; }
  if (!drt || drt <= 0) { toast("Quantia inválida"); return; }
  $app.innerHTML = `
    <div class="screen">
      <h1>Confirmar envio</h1>
      <p class="sub">Revise antes de assinar — não tem desfazer</p>
      <div class="item"><div><div class="t">Destinatário</div><div class="s">${to}</div></div></div>
      <div class="item"><div><div class="t">Valor</div></div><div class="amt out">${fmt(String(drt * DECIMALS))}</div></div>
      <div class="item"><div><div class="t">Taxa</div></div><div class="amt out">${FEE_DRT} ${SYMBOL}</div></div>
      <button class="btn" id="bSign">Assinar e enviar</button>
      <span class="link" id="bBack">Cancelar</span>
    </div>`;
  document.getElementById("bBack").onclick = () => { tab = "send"; render(); };
  document.getElementById("bSign").onclick = () => doSend(to, drt);
}

async function doSend(to, drt) {
  const b = document.getElementById("bSign");
  b.disabled = true; b.textContent = usingKeplr ? "Aprove na extensão…" : "Enviando…";
  if (demo) {
    $app.innerHTML = `
      <div class="screen receipt">
        <div class="big">🧪</div>
        <h1>Demonstração</h1>
        <p class="sub">Nada foi enviado — rede não conectada</p>
        <p class="sub">Seria: ${fmt(String(drt * DECIMALS))} para ${short(to)} · taxa ${FEE_DRT} ${SYMBOL}</p>
        <button class="btn" id="bHome">Voltar ao início</button>
      </div>`;
    document.getElementById("bHome").onclick = () => { tab = "home"; render(); refreshHome(); };
    return;
  }
  try {
    const amount = { denom: DENOM, amount: String(Math.round(drt * DECIMALS)) };
    const res = await signClient.sendTokens(address, to, [amount], "envio Droite");
    if (res.code !== 0) throw new Error(res.rawLog?.slice(0, 100));
    $app.innerHTML = `
      <div class="screen receipt">
        <div class="big">✅</div>
        <h1>Enviado!</h1>
        <p class="sub">${fmt(String(drt * DECIMALS))} para ${short(to)}</p>
        <div class="h">hash ${res.transactionHash}<br/>bloco ${res.height}</div>
        <button class="btn" id="bHome">Voltar ao início</button>
      </div>`;
    document.getElementById("bHome").onclick = () => { tab = "home"; render(); refreshHome(); };
  } catch (e) {
    toast("Falha no envio: " + e.message.slice(0, 80));
    b.disabled = false; b.textContent = "Assinar e enviar";
  }
}

async function renderStake(s) {
  s.innerHTML = topbarHTML() + `
    <h1 style="margin-bottom:4px">Stake DRT</h1>
    <p class="sub">Delegue a um validador — recompensas vêm das taxas da rede</p>
    <div class="list" id="vals"><div class="empty">carregando…</div></div>
    <span class="link" id="bBack">Voltar</span>`;
  document.getElementById("gear").onclick = () => { tab = "settings"; render(); };
  document.getElementById("bBack").onclick = () => { tab = "home"; render(); };
  try {
    const vals = await getValidators();
    const el = document.getElementById("vals");
    el.innerHTML = "";
    vals.forEach((v) => {
      const d = h(`
        <div class="item">
          <div><div class="t">${v.moniker}</div><div class="s">${short(v.addr)}</div></div>
          <button class="btn" style="width:auto;padding:10px 16px;margin:0">Delegar</button>
        </div>`);
      d.querySelector("button").onclick = () => delegateForm(v);
      el.appendChild(d);
    });
  } catch (e) { toast("Falha ao listar validadores: " + e.message.slice(0, 60)); }
}

function delegateForm(v) {
  $app.innerHTML = `
    <div class="screen">
      <h1>Delegar para ${v.moniker}</h1>
      <p class="sub">${short(v.addr)} · total em stake: ${fmt(v.tokens)}</p>
      <div class="field"><label>Quantia em ${SYMBOL}</label>
        <input id="amt" type="number" step="0.000001" min="0" placeholder="0,00"/></div>
      <button class="btn" id="bGo">Confirmar delegação</button>
      <span class="link" id="bBack">Cancelar</span>
    </div>`;
  document.getElementById("bBack").onclick = () => { tab = "stake"; render(); };
  document.getElementById("bGo").onclick = async () => {
    const drt = parseFloat(document.getElementById("amt").value);
    if (!drt || drt <= 0) { toast("Quantia inválida"); return; }
    if (demo) { toast("🧪 Demonstração — delegação não foi enviada"); return; }
    try {
      const res = await signClient.delegateTokens(address, v.addr, { denom: DENOM, amount: String(Math.round(drt * DECIMALS)) }, "delegação Droite");
      if (res.code !== 0) throw new Error(res.rawLog?.slice(0, 100));
      toast("✓ Delegação confirmada (bloco " + res.height + ")");
      tab = "stake"; render();
    } catch (e) { toast("Falha ao delegar: " + e.message.slice(0, 80)); }
  };
}

function renderSettings(s) {
  s.innerHTML = topbarHTML() + `
    <h1 style="margin-bottom:16px">Ajustes</h1>
    <div class="item"><div><div class="t">Cofre de chaves</div>
      <div class="s">${usingKeplr ? "Keplr/Leap — as chaves ficam na extensão" : "Cofre local: AES-GCM + PIN (PBKDF2 150k)"}</div></div></div>
    <div class="field" style="margin-top:16px"><label>Servidor RPC (CometBFT)</label><input id="rpcIn" value="${rpcUrl}"/></div>
    <button class="btn ghost" id="bSaveRpc">Salvar servidor</button>
    <button class="btn ghost" id="bLockNow">🔒 Bloquear agora</button>
    <button class="btn ghost" id="bWipe">Apagar cofre deste aparelho</button>
    <span class="link" id="bBack">Voltar</span>`;
  document.getElementById("gear").onclick = () => { tab = "home"; render(); };
  document.getElementById("bBack").onclick = () => { tab = "home"; render(); };
  document.getElementById("bSaveRpc").onclick = () => {
    rpcUrl = document.getElementById("rpcIn").value.trim().replace(/\/$/, "");
    localStorage.setItem(LS.rpc, rpcUrl);
    toast("Servidor salvo");
  };
  document.getElementById("bLockNow").onclick = () => lock();
  document.getElementById("bWipe").onclick = () => {
    if (confirm("Apagar o cofre? Sem a frase-semente em papel, os fundos são irrecuperáveis.")) {
      localStorage.removeItem(LS.vault);
      lock();
    }
  };
  if (demo) document.getElementById("bWipe").style.display = "none";
}

/* ── boot ────────────────────────────────── */

window.addEventListener("error", (e) => toast("Erro: " + e.message, 6000));
window.addEventListener("unhandledrejection", (e) => toast("Falha: " + String(e.reason).slice(0, 90), 6000));

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
renderLock();
