import { Injectable, UnauthorizedException } from "@nestjs/common";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export interface AuthUser {
  uid: number;
  email: string;
  role: string;
  storeId: number | null;
}

interface TokenPayload extends AuthUser {
  exp: number;
}

/**
 * Auth mínima stateless: token HMAC-SHA256 (payload.signature, base64url).
 * Sem dependência externa; trocável por JWT/OAuth depois sem tocar nos guards.
 * O segredo vem de SUPERPOS_AUTH_SECRET — fallback de desenvolvimento
 * apenas quando a env não está definida (documentado no README).
 */
@Injectable()
export class AuthService {
  private secret = process.env.SUPERPOS_AUTH_SECRET ?? "dev-only-insecure-secret";

  sign(user: AuthUser, ttlSeconds = 12 * 3600): string {
    const payload: TokenPayload = { ...user, exp: Date.now() + ttlSeconds * 1000 };
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const sig = createHmac("sha256", this.secret).update(body).digest("base64url");
    return `${body}.${sig}`;
  }

  verify(token: string): AuthUser {
    const [body, sig] = token.split(".");
    if (!body || !sig) throw new UnauthorizedException("token inválido");
    const expected = createHmac("sha256", this.secret).update(body).digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException("token inválido");
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as TokenPayload;
    if (payload.exp < Date.now()) throw new UnauthorizedException("token expirado");
    return { uid: payload.uid, email: payload.email, role: payload.role, storeId: payload.storeId };
  }

  hashPassword(password: string): string {
    const salt = randomBytes(16).toString("hex");
    return salt + ":" + scryptSync(password, salt, 32).toString("hex");
  }

  checkPassword(password: string, stored: string): boolean {
    const [salt, hash] = stored.split(":");
    if (!salt || !hash) return false;
    const candidate = scryptSync(password, salt, 32);
    const expected = Buffer.from(hash, "hex");
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  }
}
