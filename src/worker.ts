/**
 * Cloudflare Worker entry.
 *
 * Fronts a single Cloudflare Container that runs the grogu-mcp Node/Express server unchanged.
 * The container is a SQLite-backed Durable Object; this Worker forwards every HTTP request to it.
 * Env/secrets declared in wrangler (vars) and `wrangler secret put` are passed into the container,
 * where the Node process reads them from process.env as usual.
 *
 * This file is Cloudflare-runtime code (bundled by wrangler), excluded from the Node `tsc` build.
 */
import { DurableObject } from 'cloudflare:workers';

const CONTAINER_PORT = 8080;
// Stop the container this long after it goes idle (cold start on the next request is ~1-3s).
const INACTIVITY_MS = 10 * 60 * 1000;

export interface Env {
  GROGU_CONTAINER: DurableObjectNamespace<GroguContainer>;
  // Config (wrangler [vars]) + secrets (wrangler secret put) forwarded into the container:
  PUBLIC_URL: string;
  AUTH_ENABLED: string;
  DATABASE_URL: string;
  GROGU_DATABASE_URL: string;
  WAN_KENOBI_DATABASE_URL: string;
  OPENAI_API_KEY: string;
  AUTH0_ISSUER: string;
  AUTH0_AUDIENCE: string;
}

export class GroguContainer extends DurableObject<Env> {
  private readonly container: NonNullable<DurableObjectState['container']>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (!ctx.container) throw new Error('This Durable Object was not configured with a container.');
    this.container = ctx.container;
    // The inactivity timeout is not restored across DO restarts; re-arm it if already running.
    if (this.container.running) this.container.setInactivityTimeout(INACTIVITY_MS);
  }

  async fetch(request: Request): Promise<Response> {
    if (!this.container.running) {
      this.container.start({
        // Outbound TCP so `pg` can reach the external Postgres databases (public + SSL).
        enableInternet: true,
        env: {
          HOST: '0.0.0.0',
          PORT: String(CONTAINER_PORT),
          AUTH_ENABLED: this.env.AUTH_ENABLED ?? 'true',
          PUBLIC_URL: this.env.PUBLIC_URL,
          DATABASE_URL: this.env.DATABASE_URL,
          GROGU_DATABASE_URL: this.env.GROGU_DATABASE_URL,
          WAN_KENOBI_DATABASE_URL: this.env.WAN_KENOBI_DATABASE_URL,
          OPENAI_API_KEY: this.env.OPENAI_API_KEY,
          AUTH0_ISSUER: this.env.AUTH0_ISSUER,
          AUTH0_AUDIENCE: this.env.AUTH0_AUDIENCE,
        },
      });
      this.container.setInactivityTimeout(INACTIVITY_MS);
    }
    await this.waitForReady();
    return this.container.getTcpPort(CONTAINER_PORT).fetch(request);
  }

  /** Poll until the Node server is listening. Any HTTP response proves readiness (a 403 from the
   * SDK Host check still means the process is up), so we don't inspect the status. */
  private async waitForReady(): Promise<void> {
    const port = this.container.getTcpPort(CONTAINER_PORT);
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        await port.fetch('http://container/health');
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw new Error('grogu-mcp container did not become ready in time.');
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Stateless MCP server -> a single shared container instance is enough.
    const id = env.GROGU_CONTAINER.idFromName('grogu-mcp');
    return env.GROGU_CONTAINER.get(id).fetch(request);
  },
} satisfies ExportedHandler<Env>;
