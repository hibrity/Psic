import type { NextFunction, Request, Response } from "express";

/**
 * Guard simples por token estático (env FB_ADMIN_TOKEN) para as rotas de gestão.
 * Rotas públicas (link do survey, envio de resposta, stats do renderer) não usam auth.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = process.env.FB_ADMIN_TOKEN;
  if (!token) return next(); // dev/self-host sem token configurado: aberto
  if (req.header("authorization") === `Bearer ${token}` || req.header("x-admin-token") === token) {
    return next();
  }
  res.status(401).json({ error: "não autorizado" });
}
