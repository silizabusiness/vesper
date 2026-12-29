import { execFileSync } from "node:child_process";

export type Json = Record<string, unknown>;

function token(): string {
  if (process.env.MEKO_TOKEN) return process.env.MEKO_TOKEN;
  const out = execFileSync("meko", ["token"], { encoding: "utf8", env: { ...process.env, PATH: process.env.PATH + ":" + (process.env.HOME || "") + "/.local/bin" } });
  return out.trim();
}

export class Meko {
  url: string;
  token: string;
  sid: string | null = null;
  constructor(url = process.env.MEKO_URL || "http://127.0.0.1:7777/mcp") {
    this.url = url;
    this.token = token();
  }
  parse(t: string): any {
    if (/^(event|data|id|retry):/.test(t.trimStart())) {
      const l = t.split("\n").find((x) => x.startsWith("data:"));
      return l ? JSON.parse(l.slice(5)) : { raw: t };
    }
    try { return JSON.parse(t); } catch { return { raw: t }; }
  }
  headers(): Record<string, string> {
    const h: Record<string, string> = {
      Authorization: "Bearer " + this.token,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (this.sid) h["Mcp-Session-Id"] = this.sid;
    return h;
  }
  async rpc(method: string, params: unknown): Promise<any> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now() + Math.random(), method, params }),
    });
    const s = res.headers.get("mcp-session-id");
    if (s) this.sid = s;
    return this.parse(await res.text());
  }
  async init() {
    await this.rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "vesper", version: "1.0" } });
    await fetch(this.url, { method: "POST", headers: this.headers(), body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
  }
  async call(name: string, args: Record<string, unknown>): Promise<any> {
    const r = await this.rpc("tools/call", { name, arguments: args });
    if (r.error) throw new Error("Meko " + name + ": " + JSON.stringify(r.error));
    if (r.result?.isError) {
      const c = r.result?.content?.[0]?.text;
      throw new Error("Meko " + name + ": " + String(c));
    }
    const c = r.result?.content?.[0]?.text;
    let p: any = c;
    try { p = JSON.parse(c); } catch {}
    if (p && typeof p === "object" && typeof p.result === "string") {
      try { p = JSON.parse(p.result); } catch {}
    }
    return p;
  }
}

export function memoryId(obj: any): string | null {
  if (!obj || typeof obj !== "object") return null;
  if (typeof obj.id === "string") return obj.id;
  if (typeof obj.memory_id === "string") return obj.memory_id;
  if (Array.isArray(obj.results) && obj.results[0]) return memoryId(obj.results[0]);
  if (Array.isArray(obj.memories) && obj.memories[0]) return memoryId(obj.memories[0]);
  if (obj.memory) return memoryId(obj.memory);
  return null;
}

export function memoryText(m: any): string {
  return String(m?.data ?? m?.text ?? m?.memory ?? m?.content ?? "");
}
