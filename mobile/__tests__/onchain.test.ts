// Teste de integração ON-CHAIN (testnet Droite real) — só roda quando
// DROITE_E2E_RPC está definido (ex.: http://localhost:26657 com a testnet de
// 4 validadores no ar). Valida o caminho offline de assinatura contra a chain:
// signOffline → broadcast → receipt → saldo debitado, incluindo rejeição de
// sequência repetida (anti double-spend pela própria chain).
//
//   DROITE_E2E_MNEMONIC  = mnemônico da conta financiada (não commitado)
//   DROITE_E2E_ADDR      = endereço correspondente
//   npx vitest run __tests__/onchain.test.ts   (com a testnet no ar)
import { describe, it, expect } from "vitest";
import { DroiteRpc, DROITE } from "../src/rpc/droite";
import { generateWallet } from "../src/crypto/keys";

const RPC = process.env.DROITE_E2E_RPC;
const MNEMONIC = process.env.DROITE_E2E_MNEMONIC;
const ADDR = process.env.DROITE_E2E_ADDR;

describe.skipIf(!RPC || !MNEMONIC || !ADDR)("integração on-chain (testnet Droite)", () => {
  it("signOffline → broadcast → confirmação → saldo debitado; sequência repetida é rejeitada", async () => {
    const rpc = new DroiteRpc(RPC!);
    const status = await rpc.status();
    expect(status.chainId).toBe(DROITE.chainId);

    const acct = await rpc.getAccount(ADDR!);
    const balBefore = BigInt(await rpc.getBalanceUdrt(ADDR!));

    const dest = generateWallet();
    const amount = "1000000"; // 1 DRT

    const { txB64, txHash } = await rpc.signOffline(
      MNEMONIC!,
      ADDR!,
      dest.address,
      amount,
      acct.accountNumber,
      acct.sequence,
      "e2e:drote-pay"
    );
    expect(txHash).toMatch(/^[0-9A-F]{64}$/);

    const res = await rpc.broadcast(fromB64(txB64));
    expect(res.code).toBe(0);
    expect(res.hash).toBe(txHash);

    const confirmed = await rpc.findTxByHash(txHash);
    expect(confirmed).not.toBeNull();
    expect(confirmed!.code).toBe(0);

    const balAfter = BigInt(await rpc.getBalanceUdrt(ADDR!));
    expect(balAfter).toBe(balBefore - BigInt(amount) - 500n); // valor + taxa de 500 udrt

    // replay: a MESMA transação assinada não passa duas vezes na chain
    // (CometBFT recusa re-broadcast: erro interno "tx already in cache")
    await expect(rpc.broadcast(fromB64(txB64))).rejects.toThrow(
      /rejeitada|sequence|out of gas|internal error|already/i
    );
  }, 60_000);
});

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
