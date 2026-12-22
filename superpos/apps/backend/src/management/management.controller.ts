import { Body, Controller, ForbiddenException, Get, Injectable, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsEmail, IsIn, IsInt, IsOptional, IsString, Min } from "class-validator";
import { Repository } from "typeorm";
import { Plan, Store, Totem, User } from "./management.entity";
import { AuditService } from "./audit.service";
import { AuthService, type AuthUser } from "./auth.service";
import { Roles, RolesGuard } from "./roles.guard";

export class CreateStoreDto {
  @IsString() name: string;
  @IsInt() @Min(1) planId: number;
}

export class CreateTotemDto {
  @IsString() name: string;
  @IsInt() @Min(1) storeId: number;
}

export class CreateUserDto {
  @IsEmail() email: string;
  @IsString() name: string;
  @IsString() password: string;
  @IsIn(["ADMIN", "MANAGER", "OPERATOR", "CUSTOMER"]) role: "ADMIN" | "MANAGER" | "OPERATOR" | "CUSTOMER";
  @IsOptional() @IsInt() storeId?: number;
}

export class CreatePlanDto {
  @IsString() name: string;
  @IsInt() @Min(0) maxStores: number;
  @IsInt() @Min(0) maxTotemsPerStore: number;
  @IsInt() @Min(0) maxUsers: number;
  @IsOptional() @IsInt() @Min(0) monthlyPriceCents?: number;
}

@Injectable()
export class ManagementService {
  constructor(
    @InjectRepository(Plan) private readonly plans: Repository<Plan>,
    @InjectRepository(Store) private readonly stores: Repository<Store>,
    @InjectRepository(Totem) private readonly totems: Repository<Totem>,
    @InjectRepository(User) private readonly users: Repository<User>
  ) {}

  async checkStoreLimit(planId: number): Promise<void> {
    const plan = await this.plans.findOne({ where: { id: planId } });
    if (!plan || !plan.active) throw new ForbiddenException("plano inexistente ou inativo");
    const count = await this.stores.count({ where: { planId } });
    if (count >= plan.maxStores) {
      throw new ForbiddenException(`limite do plano ${plan.name} atingido: ${plan.maxStores} loja(s)`);
    }
  }

  async checkTotemLimit(storeId: number): Promise<void> {
    const store = await this.stores.findOne({ where: { id: storeId } });
    if (!store || !store.active) throw new ForbiddenException("loja inexistente ou inativa");
    const plan = await this.plans.findOne({ where: { id: store.planId } });
    const count = await this.totems.count({ where: { storeId } });
    if (plan && count >= plan.maxTotemsPerStore) {
      throw new ForbiddenException(`limite do plano ${plan.name} atingido: ${plan.maxTotemsPerStore} totem(ns) por loja`);
    }
  }

  async checkUserLimit(): Promise<void> {
    const count = await this.users.count();
    const plan = (await this.plans.find({ order: { id: "ASC" } }))[0];
    if (plan && count >= plan.maxUsers) {
      throw new ForbiddenException(`limite do plano ${plan.name} atingido: ${plan.maxUsers} usuário(s)`);
    }
  }
}

@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AuditService
  ) {}

  @Post("login")
  async login(@Body() body: { email?: string; password?: string }) {
    if (!body.email || !body.password) throw new ForbiddenException("email e senha obrigatórios");
    const user = await this.users.findOne({ where: { email: body.email.toLowerCase(), active: true } });
    if (!user || !this.authService.checkPassword(body.password, user.passwordHash)) {
      throw new ForbiddenException("credenciais inválidas");
    }
    const authUser: AuthUser = { uid: user.id, email: user.email, role: user.role, storeId: user.storeId };
    await this.audit.record(authUser, "login");
    return { token: this.authService.sign(authUser), user: { email: user.email, name: user.name, role: user.role } };
  }
}

@Controller("plans")
@UseGuards(RolesGuard)
export class PlansController {
  constructor(
    @InjectRepository(Plan) private readonly plans: Repository<Plan>,
    private readonly audit: AuditService
  ) {}

  @Get()
  list() {
    return this.plans.find();
  }

  @Post()
  @Roles("ADMIN")
  async create(@Body() dto: CreatePlanDto, @Req() req: { user?: AuthUser }) {
    const plan = await this.plans.save(this.plans.create({ monthlyPriceCents: 0, ...dto }));
    await this.audit.record(req.user ?? null, "plan.created", { id: plan.id, name: plan.name });
    return plan;
  }
}

@Controller("stores")
@UseGuards(RolesGuard)
export class StoresController {
  constructor(
    @InjectRepository(Store) private readonly stores: Repository<Store>,
    private readonly mgmt: ManagementService,
    private readonly audit: AuditService
  ) {}

  /** Público para o Scan & Go escolher a loja. */
  @Get()
  list() {
    return this.stores.find({ order: { id: "ASC" } });
  }

  @Post()
  @Roles("ADMIN", "MANAGER")
  async create(@Body() dto: CreateStoreDto, @Req() req: { user?: AuthUser }) {
    await this.mgmt.checkStoreLimit(dto.planId);
    const store = await this.stores.save(this.stores.create(dto));
    await this.audit.record(req.user ?? null, "store.created", { id: store.id, name: store.name });
    return store;
  }
}

@Controller("totems")
@UseGuards(RolesGuard)
export class TotemsController {
  constructor(
    @InjectRepository(Totem) private readonly totems: Repository<Totem>,
    private readonly mgmt: ManagementService,
    private readonly audit: AuditService
  ) {}

  @Get()
  list() {
    return this.totems.find({ order: { id: "ASC" } });
  }

  @Post()
  @Roles("ADMIN", "MANAGER")
  async create(@Body() dto: CreateTotemDto, @Req() req: { user?: AuthUser }) {
    await this.mgmt.checkTotemLimit(dto.storeId);
    const totem = await this.totems.save(this.totems.create({ lastSeenAt: new Date(), ...dto }));
    await this.audit.record(req.user ?? null, "totem.created", { id: totem.id, storeId: totem.storeId });
    return totem;
  }

  /** Heartbeat do totem — marca presença (usado no dashboard "totens ativos"). */
  @Patch(":id/heartbeat")
  async heartbeat(@Param("id") id: string) {
    await this.totems.update(Number(id), { lastSeenAt: new Date() });
    return { ok: true };
  }
}

@Controller("users")
@UseGuards(RolesGuard)
export class UsersController {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly mgmt: ManagementService,
    private readonly authService: AuthService,
    private readonly audit: AuditService
  ) {}

  @Get()
  @Roles("ADMIN", "MANAGER")
  async list() {
    const all = await this.users.find({ order: { id: "ASC" } });
    return all.map(({ passwordHash: _hash, ...u }) => u);
  }

  @Post()
  @Roles("ADMIN")
  async create(@Body() dto: CreateUserDto, @Req() req: { user?: AuthUser }) {
    await this.mgmt.checkUserLimit();
    const exists = await this.users.findOne({ where: { email: dto.email.toLowerCase() } });
    if (exists) throw new ForbiddenException("email já cadastrado");
    const user = await this.users.save(
      this.users.create({
        email: dto.email.toLowerCase(),
        name: dto.name,
        role: dto.role,
        storeId: dto.storeId ?? null,
        passwordHash: this.authService.hashPassword(dto.password),
      })
    );
    await this.audit.record(req.user ?? null, "user.created", { id: user.id, email: user.email, role: user.role });
    const { passwordHash: _hash, ...safe } = user;
    return safe;
  }
}
