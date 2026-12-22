// Adaptador da rede Droite — ÚNICO ponto que fala com a chain.
// Parâmetros abaixo vêm do próprio repositório da chain (scripts/lib.sh e
// chain/app/app.go), não são inventados: chain-id droite-1, denom udrt,
// prefixo bech32 "droite", taxa 200000 gas × 0,0025 udrt = 500 udrt.
// Se qualquer parâmetro mudar na chain, muda aqui e nos envs — nada mais.
//
// Assinatura offline: a SignDoc é montada à mão (TxBody + AuthInfo com
// sequência explícita) — a cosmjs só assina com a chave; NENHUMA chamada de
// rede acontece no signOffline. A pubkey entra como mensagem proto PubKey
// empacotada em Any (exatamente como a cosmjs/cosmos-sdk esperam).
import { StargateClient, GasPrice } from "@cosmjs/stargate";
import { DirectSecp256k1HdWallet, makeCosmoshubPath } from "@cosmjs/proto-signing";
import { TxRaw, TxBody, AuthInfo, Fee, SignerInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx.js";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx.js";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing.js";
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys.js";
import { Any } from "cosmjs-types/google/protobuf/any.js";
import Long from "long";
import { sha256 } from "@noble/hashes/sha256";
import { toHex } from "../core/canonical";

export const DROITE = {
  chainId: "droite-1",
  denom: "udrt",
  display: "DRT",
  decimals: 6,
  bech32Prefix: "droite",
  gas: "200000",
  gasPrice: "0.0025",
} as const;

export function standardFee(): { amount: { denom: string; amount: string }[]; gas: string } {
  const feeUdrt = (BigInt(DROITE.gas) * BigInt(Math.round(Number(DROITE.gasPrice) * 1e6))) / 1_000_000n;
  return { amount: [{ denom: DROITE.denom, amount: feeUdrt.toString() }], gas: DROITE.gas };
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

export interface AccountInfo {
  accountNumber: string;
  sequence: string;
}

export interface ChainStatus {
  chainId: string;
  height: number;
}

export class DroiteRpc {
  private client: StargateClient | null = null;

  constructor(private endpoint: string) {}

  async connect(): Promise<StargateClient> {
    if (!this.client) this.client = await StargateClient.connect(this.endpoint);
    return this.client;
  }

  async status(): Promise<ChainStatus> {
    const c = await this.connect();
    const chainId = await c.getChainId();
    const height = await c.getHeight();
    return { chainId, height };
  }

  async getAccount(address: string): Promise<AccountInfo> {
    const c = await this.connect();
    const acct = await c.getAccount(address);
    if (!acct) throw new Error("conta inexistente na chain: " + address);
    return { accountNumber: acct.accountNumber.toString(), sequence: acct.sequence.toString() };
  }

  async getBalanceUdrt(address: string): Promise<string> {
    const c = await this.connect();
    const coin = await c.getBalance(address, DROITE.denom);
    return coin ? coin.amount : "0";
  }

  /**
   * Assina uma transação MsgSend 100% OFFLINE: nenhuma chamada de rede.
   * Monta a SignDoc à mão (TxBody + AuthInfo com sequence/accountNumber
   * explícitos, vindos do snapshot da fila offline) e usa apenas o wallet
   * em memória para assinar. A pubkey entra empacotada como mensagem proto
   * PubKey dentro de Any (formato exigido pela chain). Devolve a tx pronta
   * para broadcast e o txHash (sha256 dos bytes da tx, hex maiúsculo).
   */
  async signOffline(
    mnemonic: string,
    sender: string,
    recipient: string,
    amountUdrt: string,
    accountNumber: string,
    sequence: string,
    memo: string
  ): Promise<{ txB64: string; txHash: string }> {
    const wallet = await DirectSecp256k1HdWallet.fromMnemonic(mnemonic, {
      prefix: DROITE.bech32Prefix,
      hdPaths: [makeCosmoshubPath(0)],
    });
    const [acct] = await wallet.getAccounts();
    if (acct.address !== sender) throw new Error("mnemonic não corresponde ao endereço do pagador");

    const fee = standardFee();
    const bodyBytes = TxBody.encode(
      TxBody.fromPartial({
        messages: [
          {
            typeUrl: "/cosmos.bank.v1beta1.MsgSend",
            value: MsgSend.encode(
              MsgSend.fromPartial({
                fromAddress: sender,
                toAddress: recipient,
                amount: [{ denom: DROITE.denom, amount: amountUdrt }],
              })
            ).finish(),
          },
        ],
        memo,
        timeoutHeight: 0n,
        extensionOptions: [],
        nonCriticalExtensionOptions: [],
      })
    ).finish();

    const pubKeyAny: Any = {
      typeUrl: "/cosmos.crypto.secp256k1.PubKey",
      value: PubKey.encode(PubKey.fromPartial({ key: acct.pubkey })).finish(),
    };
    const authInfoBytes = AuthInfo.encode(
      AuthInfo.fromPartial({
        signerInfos: [
          SignerInfo.fromPartial({
            publicKey: pubKeyAny,
            modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
            sequence: BigInt(sequence),
          }),
        ],
        fee: Fee.fromPartial({
          amount: fee.amount,
          gasLimit: BigInt(DROITE.gas),
          payer: "",
          granter: "",
        }),
      })
    ).finish();

    const signDoc = SignDoc.fromPartial({
      bodyBytes,
      authInfoBytes,
      chainId: DROITE.chainId,
      accountNumber: BigInt(accountNumber),
    });
    const signed = await wallet.signDirect(sender, signDoc as never);
    const txBytes = TxRaw.encode(
      TxRaw.fromPartial({
        bodyBytes,
        authInfoBytes,
        signatures: [b64ToBytes(signed.signature.signature)],
      })
    ).finish();
    const txHash = toHex(sha256(txBytes)).toUpperCase();
    return { txB64: bytesToB64(txBytes), txHash };
  }

  /** Envia a transação assinada e espera o receipt — chamado só quando online. */
  async broadcast(txBytes: Uint8Array, timeoutMs = 30_000): Promise<{ hash: string; height: number; code: number; rawLog: string }> {
    const c = await this.connect();
    const res = await c.broadcastTx(txBytes, timeoutMs);
    if (res.code !== 0) throw new Error(`tx rejeitada pela chain (code ${res.code}): ${res.rawLog?.slice(0, 160)}`);
    return { hash: res.transactionHash, height: res.height, code: res.code, rawLog: res.rawLog ?? "" };
  }

  async findTxByHash(hash: string): Promise<{ height: number; code: number } | null> {
    const c = await this.connect();
    try {
      const res = await c.getTx(hash);
      return res ? { height: res.height, code: res.code } : null;
    } catch {
      return null;
    }
  }
}

/** Sincroniza a fila: submete transações assinadas e confirma receipts. */
export class SyncEngine {
  constructor(
    private rpc: DroiteRpc,
    private opts: {
      resign: (paymentId: string, sequence: string) => Promise<{ txB64: string; txHash: string } | null>;
      onEvent: (ev: { paymentId: string; kind: "SUBMITTED" | "CONFIRMED" | "FAILED" | "STALE"; detail?: string }) => void;
    }
  ) {}

  async syncPending(records: { paymentId: string; txB64?: string; txHash?: string; state: string }[]): Promise<void> {
    for (const rec of records) {
      if (rec.state !== "SIGNED") continue;
      if (!rec.txB64) {
        this.opts.onEvent({ paymentId: rec.paymentId, kind: "FAILED", detail: "registro SIGNED sem transação" });
        continue;
      }
      try {
        this.opts.onEvent({ paymentId: rec.paymentId, kind: "SUBMITTED" });
        const res = await this.rpc.broadcast(DroiteRpc_decodeTx(rec.txB64));
        this.opts.onEvent({ paymentId: rec.paymentId, kind: "CONFIRMED", detail: `${res.hash}@${res.height}` });
      } catch (e) {
        const msg = String((e as Error).message ?? e);
        if (/sequence mismatch|incorrect account sequence|account sequence/i.test(msg)) {
          this.opts.onEvent({ paymentId: rec.paymentId, kind: "STALE", detail: msg });
          await this.retryWithFreshSequence(rec.paymentId);
        } else if (/insufficient funds/i.test(msg)) {
          this.opts.onEvent({ paymentId: rec.paymentId, kind: "FAILED", detail: "saldo insuficiente" });
        } else {
          this.opts.onEvent({ paymentId: rec.paymentId, kind: "FAILED", detail: msg.slice(0, 160) });
        }
      }
    }
  }

  private async retryWithFreshSequence(paymentId: string): Promise<void> {
    const next = await this.opts.resign(paymentId, "");
    if (!next) {
      this.opts.onEvent({ paymentId, kind: "FAILED", detail: "não foi possível re-assinar" });
      return;
    }
    try {
      const res = await this.rpc.broadcast(DroiteRpc_decodeTx(next.txB64));
      this.opts.onEvent({ paymentId, kind: "CONFIRMED", detail: `${res.hash}@${res.height}` });
    } catch (e) {
      this.opts.onEvent({ paymentId, kind: "FAILED", detail: String((e as Error).message).slice(0, 160) });
    }
  }
}

function DroiteRpc_decodeTx(txB64: string): Uint8Array {
  return b64ToBytes(txB64);
}
