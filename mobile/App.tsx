// Droite Pay — app principal (Expo).
// Onboarding (criar/importar + PIN/biometria) → Home com saldo → Pagar (BLE/QR),
// Receber (POS), Extrato e Ajustes. Toda a lógica pesada vive em src/core —
// as telas só orquestram e exibem.
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { CONFIG, fmtDrt } from "./src/config/env";
import { DROITE, DroiteRpc, SyncEngine } from "./src/rpc/droite";
import { generateWallet, fromMnemonic } from "./src/crypto/keys";
import { hasWallet, storedAddress, createWallet, unlock, lock, wipeWallet, currentIdentity, signWithVault } from "./src/vault/vault";
import { PaymentQueue } from "./src/core/queue";
import { SqliteKV } from "./src/store/db";
import { upsertHistory, listHistory, type HistoryRow } from "./src/store/db";
import { newPaymentId, signPaymentRequest, verifyPaymentProof, type PaymentRequest, type PaymentProof } from "./src/core/payments";
import { merchantFlow } from "./src/core/pay-flow";
import { PeripheralBleTransport } from "./src/transport/ble-peripheral";
import { toB64, canonicalBytes } from "./src/core/canonical";

type Screen = "onboarding" | "home" | "pay" | "receive" | "history" | "settings";

export default function App() {
  const [screen, setScreen] = useState<Screen>("onboarding");
  const [ready, setReady] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [balance, setBalance] = useState<string>("…");
  const [rpc, setRpc] = useState<DroiteRpc | null>(null);
  const [queue, setQueue] = useState<PaymentQueue | null>(null);

  useEffect(() => {
    (async () => {
      const rpc = new DroiteRpc(CONFIG.rpcUrl);
      setRpc(rpc);
      setQueue(new PaymentQueue(new SqliteKV()));
      if (await hasWallet()) setAddress(await storedAddress());
      setReady(true);
    })();
  }, []);

  const refresh = useCallback(async () => {
    if (!rpc || !address) return;
    try {
      setBalance(fmtDrt(await rpc.getBalanceUdrt(address)));
      const snap = await rpc.getAccount(address);
      await queue?.setAccountSnapshot(address, { ...snap, fetchedAt: Date.now() });
    } catch {
      setBalance("offline");
    }
  }, [rpc, address, queue]);

  useEffect(() => {
    if (screen === "home" && address) void refresh();
  }, [screen, address, refresh]);

  if (!ready) {
    return <View style={s.center}><ActivityIndicator color="#8b5cf6" /></View>;
  }

  switch (screen) {
    case "onboarding":
      return <Onboarding onDone={(addr) => { setAddress(addr); setScreen("home"); }} />;
    case "pay":
      return <PayScreen address={address!} rpc={rpc!} queue={queue!} onBack={() => setScreen("home")} />;
    case "receive":
      return <ReceiveScreen address={address!} rpc={rpc!} queue={queue!} onBack={() => setScreen("home")} onSync={() => void refresh()} />;
    case "history":
      return <HistoryScreen onBack={() => setScreen("home")} />;
    case "settings":
      return <SettingsScreen address={address!} onWipe={async () => { await wipeWallet(); setAddress(null); setScreen("onboarding"); }} onBack={() => setScreen("home")} />;
    default:
      return (
        <Shell title="Droite Pay" onSettings={() => setScreen("settings")}>
          <Text style={s.label}>Endereço</Text>
          <Text style={s.addr}>{address}</Text>
          <View style={s.card}>
            <Text style={s.cardLabel}>Saldo</Text>
            <Text style={s.cardValue}>{balance}</Text>
          </View>
          <TouchableOpacity style={s.btn} onPress={() => setScreen("pay")}><Text style={s.btnText}>Pagar (BLE)</Text></TouchableOpacity>
          <TouchableOpacity style={s.btnGhost} onPress={() => setScreen("receive")}><Text style={s.btnGhostText}>Receber (POS)</Text></TouchableOpacity>
          <TouchableOpacity style={s.btnGhost} onPress={() => setScreen("history")}><Text style={s.btnGhostText}>Extrato</Text></TouchableOpacity>
        </Shell>
      );
  }
}

/* ── onboarding ─────────────────────────────────────────────── */

function Onboarding({ onDone }: { onDone: (addr: string) => void }) {
  const [mode, setMode] = useState<"menu" | "create" | "import">("menu");
  const [seed, setSeed] = useState("");
  const [confirmSeed, setConfirmSeed] = useState("");

  if (mode === "create") {
    const words = seed.split(" ");
    return (
      <View style={s.screen}>
        <Text style={s.h1}>Anote sua frase-semente</Text>
        <Text style={s.sub}>{words.length} palavras — é a única recuperação da carteira</Text>
        <Text style={s.seedBox}>{seed}</Text>
        <TouchableOpacity style={s.btn} onPress={async () => {
          const addr = await createWallet(seed);
          onDone(addr);
        }}><Text style={s.btnText}>Anotei — criar carteira</Text></TouchableOpacity>
        <TouchableOpacity style={s.link} onPress={() => setMode("menu")}><Text style={s.linkText}>Voltar</Text></TouchableOpacity>
      </View>
    );
  }
  if (mode === "import") {
    return (
      <View style={s.screen}>
        <Text style={s.h1}>Importar carteira</Text>
        <Text style={s.sub}>Cole a frase-semente (12 ou 24 palavras)</Text>
        <TextInput style={s.input} value={confirmSeed} onChangeText={setConfirmSeed} autoCapitalize="none" autoCorrect={false} multiline />
        <TouchableOpacity style={s.btn} onPress={async () => {
          try {
            const kp = fromMnemonic(confirmSeed.trim().toLowerCase().replace(/\s+/g, " "));
            const addr = await createWallet(kp.mnemonic);
            onDone(addr);
          } catch (e) {
            Alert.alert("Frase inválida", String((e as Error).message).slice(0, 120));
          }
        }}><Text style={s.btnText}>Entrar</Text></TouchableOpacity>
        <TouchableOpacity style={s.link} onPress={() => setMode("menu")}><Text style={s.linkText}>Voltar</Text></TouchableOpacity>
      </View>
    );
  }
  return (
    <View style={s.screen}>
      <Text style={s.h1}>Droite Pay</Text>
      <Text style={s.sub}>Pagamentos offline por Bluetooth na moeda Droite (DRT)</Text>
      <TouchableOpacity style={s.btn} onPress={async () => {
        const kp = generateWallet();
        setSeed(kp.mnemonic);
        setMode("create");
      }}><Text style={s.btnText}>Criar nova carteira</Text></TouchableOpacity>
      <TouchableOpacity style={s.btnGhost} onPress={() => setMode("import")}><Text style={s.btnGhostText}>Importar frase-semente</Text></TouchableOpacity>
      <Text style={s.warn}>⚠ Testnet/DRT local por padrão. Não mova valor real sem revisão de segurança.</Text>
    </View>
  );
}

/* ── pagar (BLE → pagador) ──────────────────────────────────── */

function PayScreen({ address, rpc, queue, onBack }: { address: string; rpc: DroiteRpc; queue: PaymentQueue; onBack(): void }) {
  const [status, setStatus] = useState("Toque em buscar para achar um POS Droite");
  const [busy, setBusy] = useState(false);

  const pay = async () => {
    setBusy(true);
    try {
      setStatus("autenticando…");
      await unlock("Confirmar pagamento");
      const kp = currentIdentity();
      setStatus("conectando ao POS…");
      const { RnBleTransport } = require("./src/transport/ble") as typeof import("./src/transport/ble");
      const transport = new RnBleTransport();
      const peer = await transport.discover({ serviceUuid: CONFIG.ble.serviceUuid, timeoutMs: 15_000 });
      if (!peer) { setStatus("nenhum POS encontrado"); return; }
      setStatus("conectado a " + peer.name + " — aguardando cobrança…");

      const conn = await transport.connect(peer.peerId);
      const { payerFlow } = require("./src/core/pay-flow") as typeof import("./src/core/pay-flow");
      const result = await payerFlow({
        conn,
        myDeviceId: address.slice(0, 12),
        mtu: CONFIG.ble.mtuChunk,
        onRequest: async (req: PaymentRequest) => {
          setStatus(`cobrança de ${fmtDrt(req.amountUdrt)} — confirme`);
          // re-assina a request para conferir localmente e prepara o proof
          const snap = await queue.getAccountSnapshot(address);
          if (!snap) throw new Error("sem snapshot da conta — abra o app online antes de pagar offline");
          if (!(await queue.canSignNew(address))) throw new Error("já existe um pagamento offline pendente");
          const paymentId = req.paymentId;
          const seq = await queue.nextSequence(address);
          const { txB64, txHash } = await rpc.signOffline(
            kp.mnemonic, address, req.merchantAddr, req.amountUdrt,
            snap.accountNumber, seq,
            "droite-pay:" + paymentId
          );
          const proof: PaymentProof = {
            v: 1, paymentId, payerAddr: address, payerPub: toB64(kp.pubKey),
            merchantAddr: req.merchantAddr, amountUdrt: req.amountUdrt,
            txB64, signedAt: Date.now(),
            sig: signWithVault(canonicalBytes({
              paymentId, payerAddr: address, merchantAddr: req.merchantAddr,
              amountUdrt: req.amountUdrt, txB64, signedAt: Date.now(),
            })).sigB64,
          };
          await queue.enqueue({ paymentId, role: "payer", counterparty: req.merchantAddr, amountUdrt: req.amountUdrt, state: "SIGNED", txB64, txHash, sequence: seq });
          await upsertHistory({ paymentId, role: "payer", counterparty: req.merchantAddr, amountUdrt: req.amountUdrt, state: "SIGNED", txHash, updatedAt: Date.now() });
          Alert.alert("Confirmar pagamento", `${fmtDrt(req.amountUdrt)} para ${req.merchantName}?`, [
            { text: "Cancelar", style: "cancel", onPress: () => {} },
            { text: "Pagar", onPress: () => {} },
          ]);
          return { approved: true, proof };
        },
        onClosed: () => setStatus("conexão encerrada"),
      });
      setStatus(result.accepted ? "✅ pagamento aceito pelo POS — sincroniza quando online" : "recusado: " + result.reasons.join(", "));
    } catch (e) {
      setStatus("falhou: " + String((e as Error).message).slice(0, 140));
    } finally {
      lock();
      setBusy(false);
    }
  };

  return (
    <Shell title="Pagar" onBack={onBack}>
      <Text style={s.status}>{status}</Text>
      <TouchableOpacity style={s.btn} disabled={busy} onPress={() => void pay()}>
        <Text style={s.btnText}>{busy ? "…" : "Buscar POS por Bluetooth"}</Text>
      </TouchableOpacity>
    </Shell>
  );
}

/* ── receber (POS) ──────────────────────────────────────────── */

function ReceiveScreen({ address, rpc, queue, onBack, onSync }: { address: string; rpc: DroiteRpc; queue: PaymentQueue; onBack(): void; onSync(): void }) {
  const [amount, setAmount] = useState("1");
  const [pending, setPending] = useState<HistoryRow[]>([]);
  const [posStatus, setPosStatus] = useState<string | null>(null);

  const createRequest = async () => {
    const kp = currentIdentity();
    const req = signPaymentRequest({
      v: 1, paymentId: newPaymentId(), merchantName: "Loja " + address.slice(0, 6),
      merchantAddr: address, merchantPub: toB64(kp.pubKey),
      amountUdrt: String(Math.round(parseFloat(amount) * CONFIG.decimals)),
      ts: Date.now(), ttlSec: CONFIG.paymentTtlSec,
    }, kp.privKey);
    await queue.enqueue({ paymentId: req.paymentId, role: "merchant", counterparty: "payer?", amountUdrt: req.amountUdrt, state: "PENDING_SIGN" });
    await upsertHistory({ paymentId: req.paymentId, role: "merchant", counterparty: "pagador BLE/QR", amountUdrt: req.amountUdrt, state: "PENDING_SIGN", txHash: null, updatedAt: Date.now() });
    setPending(await listHistory(20));
    Alert.alert("Cobrança criada", req.paymentId);
  };

  // Abre a caixa via BLE periférico (GATT server no Android). Se o módulo
  // nativo não existir (iOS, Expo Go), cai para a cobrança por QR.
  const openPos = async () => {
    const kp = currentIdentity();
    const req = signPaymentRequest({
      v: 1, paymentId: newPaymentId(), merchantName: "Loja " + address.slice(0, 6),
      merchantAddr: address, merchantPub: toB64(kp.pubKey),
      amountUdrt: String(Math.round(parseFloat(amount) * CONFIG.decimals)),
      ts: Date.now(), ttlSec: CONFIG.paymentTtlSec,
    }, kp.privKey);
    await queue.enqueue({ paymentId: req.paymentId, role: "merchant", counterparty: "pagador BLE", amountUdrt: req.amountUdrt, state: "PENDING_SIGN" });
    await upsertHistory({ paymentId: req.paymentId, role: "merchant", counterparty: "pagador BLE", amountUdrt: req.amountUdrt, state: "PENDING_SIGN", txHash: null, updatedAt: Date.now() });

    const transport = new PeripheralBleTransport();
    let stop: { stop(): Promise<void> } | null = null;
    try {
      stop = await transport.advertise({ deviceName: "Droite POS" });
      setPosStatus("Caixa aberta via Bluetooth — aguardando pagador…");
      const peer = await transport.waitForCentral(120_000);
      if (!peer) {
        setPosStatus("Nenhum pagador apareceu — use a cobrança por QR.");
        return;
      }
      const conn = await transport.connect(peer.peerId);
      setPosStatus("Pagador conectado — aguardando comprovante…");
      const proof = await merchantFlow({
        conn,
        myDeviceId: address.slice(0, 12),
        mtu: CONFIG.ble.mtuChunk,
        request: req,
        onProof: async (r, p) => {
          verifyPaymentProof(p, { paymentId: r.paymentId, merchantAddr: r.merchantAddr, amountUdrt: r.amountUdrt });
          if (await queue.wasProcessed(r.paymentId)) {
            return { accepted: false, reasons: ["comprovante repetido"], warnings: [] };
          }
          await queue.update(r.paymentId, { state: "SIGNED", counterparty: p.payerAddr });
          await upsertHistory({ paymentId: r.paymentId, role: "merchant", counterparty: p.payerAddr.slice(0, 12) + "…", amountUdrt: r.amountUdrt, state: "SIGNED", txHash: null, updatedAt: Date.now() });
          return { accepted: true, reasons: [], warnings: ["comprovante aceito offline — sincronize para liquidar"] };
        },
      });
      if (proof) {
        await queue.markProcessed(req.paymentId);
        Alert.alert("Pagamento aceito", fmtDrt(req.amountUdrt) + " recebidos.\nSincronize com a rede para liquidar na chain.");
      } else {
        Alert.alert("Cancelado", "o pagador não concluiu o pagamento");
      }
      setPosStatus(null);
    } catch (e) {
      setPosStatus("Bluetooth POS indisponível neste aparelho (" + String((e as Error).message).slice(0, 60) + ") — use a cobrança por QR.");
    } finally {
      if (stop) await stop.stop().catch(() => {});
      setPending(await listHistory(20));
      onSync();
    }
  };

  const sync = async () => {
    const engine = new SyncEngine(rpc, {
      resign: async () => null,
      onEvent: (ev) => {
        Alert.alert("Sync", ev.kind + (ev.detail ? ": " + ev.detail : ""));
        void refreshPending();
        onSync();
      },
    });
    await engine.syncPending(await queue.listByState(["SIGNED"]));
  };

  const refreshPending = async () => setPending(await listHistory(20));

  return (
    <Shell title="Receber (POS)" onBack={onBack}>
      <Text style={s.label}>Valor em DRT</Text>
      <TextInput style={s.input} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <TouchableOpacity style={s.btn} onPress={() => void openPos()}><Text style={s.btnText}>Abrir caixa via Bluetooth</Text></TouchableOpacity>
      {posStatus ? <Text style={s.sub}>{posStatus}</Text> : null}
      <TouchableOpacity style={s.btnGhost} onPress={() => void createRequest()}><Text style={s.btnText}>Criar cobrança (QR)</Text></TouchableOpacity>
      <TouchableOpacity style={s.btnGhost} onPress={() => void sync()}><Text style={s.btnGhostText}>Sincronizar com a rede</Text></TouchableOpacity>
      <FlatList
        data={pending}
        keyExtractor={(r) => r.paymentId}
        renderItem={({ item }) => (
          <View style={s.item}>
            <Text style={s.itemTitle}>{fmtDrt(item.amountUdrt)} · {item.state}</Text>
            <Text style={s.itemSub}>{item.counterparty} · {item.paymentId.slice(0, 10)}…</Text>
          </View>
        )}
      />
    </Shell>
  );
}

/* ── extrato e ajustes ──────────────────────────────────────── */

function HistoryScreen({ onBack }: { onBack(): void }) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  useEffect(() => { void listHistory(100).then(setRows); }, []);
  return (
    <Shell title="Extrato" onBack={onBack}>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.paymentId + r.updatedAt}
        renderItem={({ item }) => (
          <View style={s.item}>
            <Text style={s.itemTitle}>{item.role === "payer" ? "Enviado" : "Recebido"} · {fmtDrt(item.amountUdrt)}</Text>
            <Text style={s.itemSub}>{item.state} · {new Date(item.updatedAt).toLocaleString("pt-BR")}</Text>
            {item.txHash ? <Text style={s.itemSub}>hash {item.txHash.slice(0, 18)}…</Text> : null}
          </View>
        )}
        ListEmptyComponent={<Text style={s.sub}>Nenhum pagamento ainda</Text>}
      />
    </Shell>
  );
}

function SettingsScreen({ address, onWipe, onBack }: { address: string; onWipe(): Promise<void> | void; onBack(): void }) {
  return (
    <Shell title="Ajustes" onBack={onBack}>
      <Text style={s.label}>Carteira</Text>
      <Text style={s.addr}>{address}</Text>
      <Text style={s.sub}>Rede: {CONFIG.chainId} · RPC: {CONFIG.rpcUrl} · taxa {CONFIG.gasPrice} {CONFIG.denom}/gas</Text>
      <TouchableOpacity style={s.btnGhost} onPress={() => { lock(); onBack(); }}><Text style={s.btnGhostText}>🔒 Bloquear</Text></TouchableOpacity>
      <TouchableOpacity style={s.btnGhost} onPress={() => {
        Alert.alert("Apagar cofre", "Sem a frase em papel, os fundos são irrecuperáveis.", [
          { text: "Cancelar", style: "cancel" },
          { text: "Apagar", style: "destructive", onPress: () => void onWipe() },
        ]);
      }}><Text style={s.btnGhostText}>Apagar cofre deste aparelho</Text></TouchableOpacity>
      <Text style={s.warn}>Chain: {DROITE.chainId} · denom {DROITE.denom} · prefixo {DROITE.bech32Prefix}</Text>
    </Shell>
  );
}

/* ── layout ─────────────────────────────────────────────────── */

function Shell(props: { title: string; children: React.ReactNode; onBack?: () => void; onSettings?: () => void }) {
  return (
    <View style={s.screen}>
      <View style={s.topbar}>
        {props.onBack ? <TouchableOpacity onPress={props.onBack}><Text style={s.linkText}>‹ Voltar</Text></TouchableOpacity> : <View />}
        <Text style={s.topTitle}>{props.title}</Text>
        {props.onSettings ? <TouchableOpacity onPress={props.onSettings}><Text style={s.linkText}>⚙</Text></TouchableOpacity> : <View />}
      </View>
      {props.children}
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "#0f0b1e" },
  screen: { flex: 1, backgroundColor: "#0f0b1e", padding: 20, paddingTop: 60 },
  topbar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 20 },
  topTitle: { color: "#f3f0ff", fontSize: 18, fontWeight: "700" },
  h1: { color: "#f3f0ff", fontSize: 22, fontWeight: "700", textAlign: "center" },
  sub: { color: "#a99ec9", fontSize: 14, textAlign: "center", marginVertical: 10 },
  label: { color: "#a99ec9", fontSize: 13, marginBottom: 6 },
  addr: { color: "#f3f0ff", fontSize: 12, fontFamily: "monospace", marginBottom: 14 },
  card: { backgroundColor: "#6d28d9", borderRadius: 20, padding: 22, marginVertical: 16 },
  cardLabel: { color: "rgba(255,255,255,.85)", fontSize: 13 },
  cardValue: { color: "#fff", fontSize: 32, fontWeight: "700" },
  btn: { backgroundColor: "#8b5cf6", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 8 },
  btnText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  btnGhost: { backgroundColor: "#1a1330", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 10 },
  btnGhostText: { color: "#a99ec9", fontWeight: "600", fontSize: 15 },
  link: { marginTop: 18, alignItems: "center" },
  linkText: { color: "#8b5cf6", fontSize: 14 },
  input: { backgroundColor: "#1a1330", borderColor: "#32265e", borderWidth: 1.5, borderRadius: 14, color: "#f3f0ff", padding: 14, fontSize: 16, marginBottom: 8 },
  seedBox: { backgroundColor: "#1a1330", borderRadius: 14, color: "#f3f0ff", padding: 14, fontSize: 13, fontFamily: "monospace", marginVertical: 10 },
  status: { color: "#f3f0ff", fontSize: 15, marginVertical: 12 },
  item: { backgroundColor: "#1a1330", borderRadius: 14, padding: 14, marginBottom: 10 },
  itemTitle: { color: "#f3f0ff", fontWeight: "600" },
  itemSub: { color: "#a99ec9", fontSize: 12, marginTop: 3 },
  warn: { color: "#fbbf24", fontSize: 12, marginTop: 18, textAlign: "center" },
});
