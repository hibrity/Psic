// Vault de chaves — regra de ouro: chave privada NUNCA vai para log, banco ou
// estado do React. O mnemônico fica no SecureStore (iOS Keychain / Android
// Keystore, cifrado pelo SO). Acesso é precedido de biometria ou PIN via
// expo-local-authentication. O desbloqueio carrega a chave só na memória
// do processo e zera referências no lock().
import * as SecureStore from "expo-secure-store";
import * as LocalAuthentication from "expo-local-authentication";
import { fromMnemonic, type DroiteKeyPair } from "../crypto/keys";
import { toB64 } from "../core/canonical";

const SEED_KEY = "droite.vault.seed";
const ADDR_KEY = "droite.vault.address";

export class VaultLockedError extends Error {}

let unlocked: DroiteKeyPair | null = null;

export async function hasWallet(): Promise<boolean> {
  return (await SecureStore.getItemAsync(SEED_KEY)) !== null;
}

export async function storedAddress(): Promise<string | null> {
  return SecureStore.getItemAsync(ADDR_KEY);
}

export async function createWallet(mnemonic: string): Promise<string> {
  const kp = fromMnemonic(mnemonic);
  await SecureStore.setItemAsync(SEED_KEY, mnemonic, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  await SecureStore.setItemAsync(ADDR_KEY, kp.address);
  return kp.address;
}

/** Exige biometria (ou PIN/Padrão do aparelho) antes de carregar a chave. */
export async function authenticate(reason: string): Promise<boolean> {
  const has = await LocalAuthentication.hasHardwareAsync();
  const enrolled = await LocalAuthentication.isEnrolledAsync();
  if (!has || !enrolled) return true; // sem biometria no aparelho → confia no lock do SO
  const res = await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: "Cancelar" });
  return res.success;
}

export async function unlock(reason: string): Promise<DroiteKeyPair> {
  if (!(await authenticate(reason))) throw new VaultLockedError("autenticação recusada");
  const mnemonic = await SecureStore.getItemAsync(SEED_KEY);
  if (!mnemonic) throw new VaultLockedError("nenhuma carteira neste aparelho");
  unlocked = fromMnemonic(mnemonic);
  return unlocked;
}

/** Identidade desbloqueada — só os módulos de assinatura devem usar. */
export function currentIdentity(): DroiteKeyPair {
  if (!unlocked) throw new VaultLockedError("cofre travado");
  return unlocked;
}

export function lock(): void {
  unlocked = null;
}

/** Assina bytes com a chave desbloqueada (comprovantes Droite Pay). */
export function signWithVault(bytes: Uint8Array): { sigB64: string; pubB64: string; address: string } {
  const kp = currentIdentity();
  const { signBytes } = require("../crypto/keys") as typeof import("../crypto/keys");
  return { sigB64: toB64(signBytes(kp.privKey, bytes)), pubB64: toB64(kp.pubKey), address: kp.address };
}

export async function wipeWallet(): Promise<void> {
  lock();
  await SecureStore.deleteItemAsync(SEED_KEY);
  await SecureStore.deleteItemAsync(ADDR_KEY);
}
