import { handle } from "./app";
import { D1Store } from "./meter";

export interface Env { DB: D1Database; SALT: string; ADMIN_TOKEN?: string }

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handle(req, { store: new D1Store(env.DB), salt: env.SALT || "webread", adminToken: env.ADMIN_TOKEN, waitUntil: (p) => ctx.waitUntil(p) }, env.DB);
  },
} satisfies ExportedHandler<Env>;
