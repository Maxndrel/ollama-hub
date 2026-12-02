import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import { defineTool, ToolExecutionError, type Tool } from "./types.js";

const DEFAULT_MAX_BYTES = 32_768;
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TEXT_TYPE = /^(text\/|application\/(json|xml|xhtml\+xml)|application\/[\w.+-]+\+(json|xml))/i;

export type HostLookup = (hostname: string) => Promise<readonly string[]>;

export interface FetchUrlOptions {
  readonly maxBytes?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxRedirects?: number | undefined;
  /** Test seams. Defaults are the global fetch and the system resolver. */
  readonly fetchImpl?: typeof fetch | undefined;
  readonly lookup?: HostLookup | undefined;
}

function isPrivateV4(address: string): boolean {
  const parts = address.split(".").map(Number);
  const [a, b] = parts;
  if (a === undefined || b === undefined) {
    return true;
  }
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && parts[2] === 0) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

function isPrivateV6(address: string): boolean {
  const lower = (address.split("%")[0] ?? address).toLowerCase();
  if (lower === "::" || lower === "::1") {
    return true;
  }
  if (lower.startsWith("::ffff:")) {
    const rest = lower.slice("::ffff:".length);
    return isIP(rest) === 4 ? isPrivateV4(rest) : true;
  }
  return /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith("ff");
}

/** True for anything that is not a public, routable address. Unparseable input counts as private. */
export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    return isPrivateV4(address);
  }
  if (version === 6) {
    return isPrivateV6(address);
  }
  return true;
}

async function defaultLookup(hostname: string): Promise<readonly string[]> {
  const results = await lookup(hostname, { all: true });
  return results.map((result) => result.address);
}

function parseHttpUrl(text: string): URL {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new ToolExecutionError("That is not a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ToolExecutionError("Only http and https URLs are allowed.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ToolExecutionError("URLs with credentials are not allowed.");
  }
  return url;
}

async function assertPublicHost(url: URL, lookupHost: HostLookup): Promise<void> {
  const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new ToolExecutionError("That address is not allowed.");
  }
  let addresses: readonly string[];
  if (isIP(host) !== 0) {
    addresses = [host];
  } else {
    try {
      addresses = await lookupHost(host);
    } catch {
      throw new ToolExecutionError("Could not resolve the host.");
    }
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new ToolExecutionError("That address is not allowed.");
  }
}

/** Returns the bytes of a stream read result, or null when the stream is finished. */
function parseChunk(result: unknown): Uint8Array | null {
  if (typeof result !== "object" || result === null) {
    return null;
  }
  const done: unknown = Reflect.get(result, "done");
  const value: unknown = Reflect.get(result, "value");
  if (done === true || !(value instanceof Uint8Array)) {
    return null;
  }
  return value;
}

async function readLimited(
  response: Response,
  maxBytes: number,
): Promise<{ readonly text: string; readonly truncated: boolean }> {
  if (response.body === null) {
    return { text: "", truncated: false };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const chunk = parseChunk(await reader.read());
    if (chunk === null) {
      break;
    }
    const value = chunk;
    const room = maxBytes - total;
    if (value.byteLength >= room) {
      chunks.push(value.subarray(0, room));
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  return { text: new TextDecoder().decode(Buffer.concat(chunks)), truncated };
}

/**
 * GET-only fetch of public web pages. Every hop (including redirects) is checked against
 * private address ranges first. Known limit: fetch resolves DNS again itself, so a hostile
 * DNS server could answer differently the second time (DNS rebinding). Acceptable for a
 * local single-user tool; revisit before exposing the gateway to other users.
 */
export function createFetchUrlTool(options: FetchUrlOptions = {}): Tool {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const lookupHost = options.lookup ?? defaultLookup;

  return defineTool({
    name: "fetch_url",
    description: "Fetch a public web page or JSON document with a GET request and return its text.",
    permission: "read",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full http or https URL." },
      },
      required: ["url"],
      additionalProperties: false,
    },
    argsSchema: z.object({ url: z.string().min(1).max(2000) }),
    execute: async ({ url }, signal) => {
      const deadline = AbortSignal.timeout(timeoutMs);
      const combined = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
      let current = parseHttpUrl(url);

      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        await assertPublicHost(current, lookupHost);
        let response: Response;
        try {
          response = await fetchImpl(current, {
            method: "GET",
            redirect: "manual",
            signal: combined,
            headers: {
              Accept: "text/*, application/json;q=0.9",
              "User-Agent": "ollama-hub-tool/0.1",
            },
          });
        } catch (error) {
          if (signal?.aborted === true) {
            throw error;
          }
          throw new ToolExecutionError("The request failed or timed out.");
        }

        if (REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (location === null) {
            throw new ToolExecutionError("The server sent a redirect without a location.");
          }
          current = parseHttpUrl(new URL(location, current).toString());
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          throw new ToolExecutionError(`The server answered with HTTP ${String(response.status)}.`);
        }
        const type = response.headers.get("content-type") ?? "";
        if (type !== "" && !TEXT_TYPE.test(type)) {
          await response.body?.cancel();
          throw new ToolExecutionError(`Unsupported content type: ${type.split(";")[0] ?? type}.`);
        }
        const { text, truncated } = await readLimited(response, maxBytes);
        return truncated ? `${text}\n[download truncated at ${String(maxBytes)} bytes]` : text;
      }
      throw new ToolExecutionError("Too many redirects.");
    },
  });
}
