// Chaves e endereços Droite — derivação idêntica à da chain (Cosmos SDK):
// mnemônico BIP39 → seed BIP32 → caminho m/44'/118'/0'/0/0 → chave secp256k1.
// Endereço = bech32("droite", ripemd160(sha256(pubkey))) — validado contra o
// binário droited nos testes de integração (não é suposição às cegas).
// A mesma chave privada assina a transação da chain (via cosmjs) e os
// comprovantes de pagamento (via noble/secp256k1) — uma chave, dois usos.
import { HDKey } from "@scure/bip32";
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { secp256k1 } from "@noble/curves/secp256k1";
import { sha256 } from "@noble/hashes/sha256";
import { ripemd160 } from "@noble/hashes/ripemd160";
import { bech32 } from "@scure/base";

export const BECH32_PREFIX = "droite";
const COIN_TYPE = 118;
const DERIVATION_PATH = `m/44'/${COIN_TYPE}'/0'/0/0`;

export interface DroiteKeyPair {
  mnemonic: string;
  privKey: Uint8Array;
  pubKey: Uint8Array;
  address: string;
}

export function generateWallet(): DroiteKeyPair {
  return fromMnemonic(generateMnemonic(wordlist, 256));
}

export function fromMnemonic(mnemonic: string): DroiteKeyPair {
  if (!validateMnemonic(mnemonic, wordlist)) throw new Error("frase-semente inválida");
  const seed = mnemonicToSeedSync(mnemonic);
  const hd = HDKey.fromMasterSeed(seed).derive(DERIVATION_PATH);
  if (!hd.privateKey || !hd.publicKey) throw new Error("derivação falhou");
  const privKey = hd.privateKey;
  const pubKey = secp256k1.getPublicKey(privKey, true);
  return { mnemonic, privKey, pubKey, address: addressFromPubKey(pubKey) };
}

export function addressFromPubKey(pubKey: Uint8Array): string {
  const hash = ripemd160(sha256(pubKey));
  return bech32.encode(BECH32_PREFIX, bech32.toWords(hash));
}

export function signBytes(privKey: Uint8Array, bytes: Uint8Array): Uint8Array {
  const sig = secp256k1.sign(sha256(bytes), privKey, { prehash: false });
  const out = new Uint8Array(64);
  out.set(toPadded32(sig.r), 0);
  out.set(toPadded32(sig.s), 32);
  return out;
}

function toPadded32(n: bigint): Uint8Array {
  const hex = n.toString(16).padStart(64, "0");
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function verifyBytes(pubKey: Uint8Array, sig: Uint8Array, bytes: Uint8Array): boolean {
  try {
    return secp256k1.verify(sig, sha256(bytes), pubKey, { prehash: false });
  } catch {
    return false;
  }
}
