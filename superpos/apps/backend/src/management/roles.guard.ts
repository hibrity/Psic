import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthService, type AuthUser } from "./auth.service";

export const ROLES_KEY = "superpos:roles";
/** Endpoint exige autenticação e um dos papéis. Sem o decorator, a rota fica pública. */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const req = context.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    if (!header?.startsWith("Bearer ")) throw new UnauthorizedException("autenticação necessária");
    let user: AuthUser;
    try {
      user = this.auth.verify(header.slice(7));
    } catch (e) {
      throw new UnauthorizedException((e as Error).message);
    }
    if (!required.includes(user.role)) {
      throw new ForbiddenException(`papel ${user.role} não tem acesso a este recurso`);
    }
    req.user = user;
    return true;
  }
}
