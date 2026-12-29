import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type Json = Record<string, unknown>;

function token(): string {
  if (process.env.MEKO_TOKEN) return process.env.MEKO_TOKEN.trim();
  const out = execFileSync("meko", ["token"], { encoding: "utf8", env: { ...process.env, PATH: process.env.PATH + ":" + (process.env.HOME || "") + "/.local/bin" } });
  return out.trim();
}

export class MekoQuotaError extends Error {
  quota = true;
}

export function isQuotaError(e: unknown): boolean {
  const m = String((e as any)?.message || e || "");
  if (e instanceof MekoQuotaError) return true;
  return /quota|limit exceeded|LIMIT|usage limit|allowance|429|402|too many requests|rate limit|FREE_TIER|exhausted/i.test(m);
}

const READ_TOOLS = new Set(["context_search", "knowledgebase_search", "memory_search", "memory_get_by_id", "memory_get_all", "conversation_get"]);
const SEARCH_TOOLS = new Set(["context_search", "knowledgebase_search", "memory_search"]);

export const mekoStats = { calls: 0, searches: 0, adds: 0, cacheHits: 0, byTool: {} as Record<string, number> };

let rpcId = 0;

export class Meko {
  url: string;
  token: string;
  sid: string | null = null;
  cloud: boolean;
  transientRetries = 0;
  cache = new Map<string, any>();
  constructor(url = process.env.MEKO_URL || "http://127.0.0.1:7777/mcp") {
    this.url = url;
    this.token = token();
    this.cloud = /mekodata\.ai/i.test(url) || process.env.MEKO_CLOUD === "1";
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
      // Meko Cloud asks clients to identify themselves with a User-Agent.
      "User-Agent": "vesper/1.0 (+https://github.com/silizabusiness/vesper)",
    };
    if (this.sid) h["Mcp-Session-Id"] = this.sid;
    return h;
  }
  async rpc(method: string, params: unknown): Promise<any> {
    // Meko Cloud rejects non-integer ids ("id must be a string or integer").
    const res = await fetch(this.url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    const s = res.headers.get("mcp-session-id");
    if (s) this.sid = s;
    const text = await res.text();
    if ([502, 503, 504].includes(res.status) && this.transientRetries < 2) {
      // Meko Cloud occasionally answers 502 for a moment; retry before surfacing it.
      this.transientRetries++;
      await new Promise((r) => setTimeout(r, 800 * this.transientRetries));
      try {
        return await this.rpc(method, params);
      } finally {
        this.transientRetries--;
      }
    }
    if (res.status === 404 && this.sid && method !== "initialize") {
      // Session expired: start a new one and retry once.
      this.sid = null;
      await this.init();
      return this.rpc(method, params);
    }
    if (!res.ok) {
      const msg = "Meko HTTP " + res.status + ": " + text.slice(0, 300);
      if (res.status === 429 || res.status === 402) throw new MekoQuotaError(msg);
      throw new Error(msg);
    }
    return this.parse(text);
  }
  async init() {
    await this.rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "vesper", version: "1.0" } });
    await fetch(this.url, { method: "POST", headers: this.headers(), body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
  }
  cacheKey(name: string, args: Record<string, unknown>) {
    // Search results do not depend on which conversation nests the trace, so ignore conversation_id.
    const a: Record<string, unknown> = { ...args };
    if (SEARCH_TOOLS.has(name)) delete a.conversation_id;
    return name + " " + JSON.stringify(a, Object.keys(a).sort());
  }
  clearCache() { this.cache.clear(); }
  async call(name: string, args: Record<string, unknown>): Promise<any> {
    const cacheable = READ_TOOLS.has(name) && process.env.VESPER_MEKO_CACHE !== "0";
    const key = cacheable ? this.cacheKey(name, args) : "";
    if (cacheable && this.cache.has(key)) {
      mekoStats.cacheHits++;
      return structuredClone(this.cache.get(key));
    }
    const r = await this.rpc("tools/call", { name, arguments: args });
    mekoStats.calls++;
    mekoStats.byTool[name] = (mekoStats.byTool[name] || 0) + 1;
    if (SEARCH_TOOLS.has(name)) mekoStats.searches++;
    if (name === "memory_add") mekoStats.adds++;
    if (r.error) {
      const msg = "Meko " + name + ": " + JSON.stringify(r.error);
      if (isQuotaError(msg)) throw new MekoQuotaError(msg);
      throw new Error(msg);
    }
    if (r.result?.isError) {
      const c = r.result?.content?.[0]?.text;
      const msg = "Meko " + name + ": " + String(c);
      if (isQuotaError(msg)) throw new MekoQuotaError(msg);
      throw new Error(msg);
    }
    const c = r.result?.content?.[0]?.text;
    let p: any = c;
    try { p = JSON.parse(c); } catch {}
    if (p && typeof p === "object" && typeof p.result === "string") {
      try { p = JSON.parse(p.result); } catch {}
    }
    if (p && typeof p === "object" && typeof p.error === "string" && /quota|limit/i.test(p.error)) {
      throw new MekoQuotaError("Meko " + name + ": " + JSON.stringify(p).slice(0, 300));
    }
    if (cacheable && p !== undefined) this.cache.set(key, structuredClone(p));
    return p;
  }

  /** Upload a local document into a datapack knowledge base (local Meko or Meko Cloud). */
  async uploadKnowledge(file: string, pack: { id: string; conv: string }, agent = "vesper-seed"): Promise<any> {
    if (!this.cloud) {
      return this.call("knowledgebase_upload_file", {
        agent_id: agent,
        conversation_id: pack.conv,
        datapack_id: pack.id,
        path: file,
      });
    }
    // Meko Cloud: request a presigned S3 POST, then send the bytes.
    const buf = fs.readFileSync(file);
    const req = await this.call("knowledgebase_upload_document", {
      agent_id: agent,
      conversation_id: pack.conv,
      datapack_id: pack.id,
      filename: path.basename(file),
      size: buf.length,
      content_hash: crypto.createHash("sha256").update(buf).digest("hex"),
      content_head_base64: buf.subarray(0, 3072).toString("base64"),
    });
    if (req?.already_uploaded || !req?.url) return req;
    const form = new FormData();
    const fields = req.fields || {};
    for (const k of Object.keys(fields)) form.append(k, String(fields[k]));
    form.append("file", new Blob([buf]), path.basename(file));
    const up = await fetch(req.url, { method: "POST", body: form });
    if (!up.ok) throw new Error("Meko knowledge upload failed: S3 HTTP " + up.status + " " + (await up.text()).slice(0, 200));
    mekoStats.byTool["s3_upload"] = (mekoStats.byTool["s3_upload"] || 0) + 1;
    return req;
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
