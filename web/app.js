// Droite — carteira web estilo banco.
// Fala direto com a RPC (CometBFT :26657) da rede via cosmjs.
// Protótipo: a frase-semente fica no aparelho (localStorage) — não use com fundos reais.

import { StargateClient, SigningStargateClient, GasPrice } from "https://esm.sh/@cosmjs/stargate@0.32.4";
import { DirectSecp256k1HdWallet } from "https://esm.sh/@cosmjs/proto-signing@0.32.4";
import QRCode from "https://esm.sh/qrcode@1.5.3";

const DENOM = "udrt";
const SYMBOL = "DRT";
const DECIMALS = 1_000_000;
const PREFIX = "droite";
const FEE_DRT = 0.0005; // 200.000 gas × 0,0025 udrt

const LS = {
  rpc: "droite.rpc",
  seed: "droite.seed",      // base64 da frase-semente (protótipo)
  pin: "droite.pin",        // sha256 do PIN
};

const $app = document.getElementById("app");

let rpcUrl = localStorage.getItem(LS.rpc) || "http://localhost:26657";
let wallet = null;          // DirectSecp256k1HdWallet (sessão desbloqueada)
let address = null;
let client = null;          // StargateClient (leitura)
let signClient = null;      // SigningStargateClient (envio/stake)
let tab = "home";

/* ── utilitários ─────────────────────────── */

const fmt = (udrt) => (Number(udrt) / DECIMALS).toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 6 }) + " " + SYMBOL;
const short = (a) => a ? a.slice(0, 10) + "…" + a.slice(-6) : "";
const b64 = { enc: (s) => btoa(unescape(encodeURIComponent(s))), dec: (s) => decodeURIComponent(escape(atob(s))) };

async function sha256(txt) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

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

/* ── rede ────────────────────────────────── */

async function connectRead() {
  client = await StargateClient.connect(rpcUrl);
  return client.getChainId();
}

async function connectSign() {
  signClient = await SigningStargateClient.connectWithSigner(rpcUrl, wallet, {
    gasPrice: GasPrice.fromString("0.0025" + DENOM),
  });
}

async function getBalance() {
  const c = await client.getBalance(address, DENOM);
  return c ? c.amount : "0";
}

async function getTxs() {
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
    <div class="net">Droite · <b>●</b> ${rpcUrl.replace(/^https?:\/\//, "")}</div>
    <button class="gear" id="gear">⚙</button>
  </div>`;

/* ── tela de bloqueio (PIN / entrar) ─────── */

function renderLock() {
  const pinHash = localStorage.getItem(LS.pin);
  const hasSeed = localStorage.getItem(LS.seed);

  if (pinHash && hasSeed) { pinPad(); return; }

  $app.innerHTML = `
    <div class="screen">
      <img class="logo" src="icon.svg" alt="Droite"/>
      <h1>Droite</h1>
      <p class="sub">Carteira da moeda DRT</p>
      ${hasSeed ? `<button class="btn" id="bPin">Definir PIN e entrar</button>` : ""}
      <button class="btn" id="bCreate">Criar nova carteira</button>
      <button class="btn ghost" id="bImport">Importar frase-semente</button>
      <div class="warn">⚠ Protótipo para testnet: a frase-semente fica salva no aparelho sem criptografia forte. Nunca use uma seed com fundos reais.</div>
      <span class="link" id="bRpc">Servidor RPC: ${rpcUrl} (alterar)</span>
    </div>`;

  document.getElementById("bCreate").onclick = () => createWallet();
  document.getElementById("bImport").onclick = () => importWallet();
  if (hasSeed) document.getElementById("bPin").onclick = () => setupPin();
  document.getElementById("bRpc").onclick = () => changeRpc();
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
      else if (k === "✓") { await checkPin(code); return; }
      else if (code.length < 4) code += k;
      draw();
      if (code.length === 4) await checkPin(code);
    };
    pad.appendChild(b);
  });

  document.getElementById("bForget").onclick = () => {
    localStorage.removeItem(LS.seed); localStorage.removeItem(LS.pin);
    renderLock();
  };
}

async function checkPin(code) {
  const hash = await sha256(code);
  if (hash === localStorage.getItem(LS.pin)) await unlock();
  else { toast("PIN errado"); pinPad("PIN errado — tente de novo"); }
}

async function unlock() {
  wallet = await DirectSecp256k1HdWallet.fromMnemonic(b64.dec(localStorage.getItem(LS.seed)), { prefix: PREFIX });
  [address] = await wallet.getAccounts();
  await connectRead();
  await connectSign();
  render();
  refreshHome();
}

async function setupPin() {
  let first = null;
  let code = "";
  $app.innerHTML = `
    <div class="screen">
      <img class="logo" src="icon.svg" alt=""/>
      <h1 id="pinMsg">Crie um PIN (4 dígitos)</h1>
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
        else if (first === code) { localStorage.setItem(LS.pin, await sha256(code)); await unlock(); }
        else { toast("PINs diferentes — recomece"); first = null; code = ""; document.getElementById("pinMsg").textContent = "Crie um PIN (4 dígitos)"; draw(); }
      }
    };
    document.getElementById("pad").appendChild(b);
  });
}

async function createWallet() {
  wallet = await DirectSecp256k1HdWallet.generate(24);
  const { mnemonic } = wallet;
  [address] = await wallet.getAccounts();
  $app.innerHTML = `
    <div class="screen">
      <h1>Anote sua frase-semente</h1>
      <p class="sub">Ela é a única forma de recuperar a carteira. Guarde em papel, sem foto.</p>
      <textarea readonly id="seedTxt">${mnemonic}</textarea>
      <button class="btn" id="bCopy">Copiar frase</button>
      <button class="btn ghost" id="bOk">Anotei — criar carteira</button>
    </div>`;
  document.getElementById("bCopy").onclick = async () => {
    await navigator.clipboard.writeText(mnemonic); toast("Frase copiada");
  };
  document.getElementById("bOk").onclick = () => {
    localStorage.setItem(LS.seed, b64.enc(mnemonic));
    setupPin();
  };
}

function importWallet() {
  $app.innerHTML = `
    <div class="screen">
      <h1>Importar carteira</h1>
      <p class="sub">Cole sua frase-semente (12 ou 24 palavras)</p>
      <textarea id="seedIn" placeholder="palavra1 palavra2 …"></textarea>
      <button class="btn" id="bGo">Entrar</button>
      <span class="link" id="bBack">Voltar</span>
    </div>`;
  document.getElementById("bBack").onclick = () => renderLock();
  document.getElementById("bGo").onclick = async () => {
    const m = document.getElementById("seedIn").value.trim().toLowerCase().replace(/\s+/g, " ");
    try {
      const w = await DirectSecp256k1HdWallet.fromMnemonic(m, { prefix: PREFIX });
      localStorage.setItem(LS.seed, b64.enc(m));
      wallet = w;
      setupPin();
    } catch (e) {
      toast("Frase inválida: " + e.message.slice(0, 80));
    }
  };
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
  QRCode.toCanvas(address, { width: 240, margin: 1 }).then((c) => document.getElementById("qr").appendChild(c));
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
  b.disabled = true; b.textContent = "Enviando…";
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
    try {
      const res = await signClient.delegateTokens(address, v.addr, { denom: DENOM, amount: String(Math.round(drt * DECIMALS)) }, "delegação Droite");
      if (res.code !== 0) throw new Error(res.rawLog?.slice(0, 100));
      toast("✓ Delegação confirmada (bloco " + res.height + ")");
      tab = "stake"; render();
    } catch (e) { toast("Falha ao delegar: " + e.message.slice(0, 80)); }
  };
}

function renderSettings(s) {
  const hasPin = !!localStorage.getItem(LS.pin);
  s.innerHTML = topbarHTML() + `
    <h1 style="margin-bottom:16px">Ajustes</h1>
    <div class="field"><label>Servidor RPC (CometBFT)</label><input id="rpcIn" value="${rpcUrl}"/></div>
    <button class="btn ghost" id="bSaveRpc">Salvar servidor</button>
    <button class="btn ghost" id="bPin">${hasPin ? "Trocar PIN" : "Criar PIN"}</button>
    <button class="btn ghost" id="bSair">Sair da carteira (apaga a sessão)</button>
    <span class="link" id="bBack">Voltar</span>`;
  document.getElementById("gear").onclick = () => { tab = "home"; render(); };
  document.getElementById("bBack").onclick = () => { tab = "home"; render(); };
  document.getElementById("bSaveRpc").onclick = () => {
    rpcUrl = document.getElementById("rpcIn").value.trim().replace(/\/$/, "");
    localStorage.setItem(LS.rpc, rpcUrl);
    toast("Servidor salvo");
  };
  document.getElementById("bPin").onclick = () => setupPin();
  document.getElementById("bSair").onclick = () => {
    wallet = null; address = null; signClient = null;
    localStorage.removeItem(LS.seed); localStorage.removeItem(LS.pin);
    renderLock();
  };
}

/* ── boot ────────────────────────────────── */

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
renderLock();
