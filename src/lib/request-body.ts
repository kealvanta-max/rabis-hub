import "server-only";
import { NextResponse } from "next/server";

/** Expected client or service errors. Never reflect an exception from a provider. */
export class RequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter?: number) {
    super(message);
  }
}

export function errorResponse(error: unknown) {
  const problem = error instanceof RequestError
    ? error
    : new RequestError(503, "service-unavailable", "We could not complete that request. Please try again shortly.");
  if (!(error instanceof RequestError)) console.error("[api] unexpected service error");
  return NextResponse.json({
    error: problem.message,
    code: problem.code,
    retryable: problem.status === 422 || problem.status === 429 || problem.status >= 500,
    ...(problem.retryAfter ? { retryAfter: problem.retryAfter } : {}),
  }, {
    status: problem.status,
    headers: { "Cache-Control": "private, no-store", ...(problem.retryAfter ? { "Retry-After": String(problem.retryAfter) } : {}) },
  });
}

/** Bound chunked bodies too, before formData()/JSON parsing allocates anything large. */
export async function readBytes(request: Request | Response, maxBytes: number) {
  const tooLarge = new RequestError(413, "body-too-large", "That file or request is too large.");
  if (Number(request.headers.get("content-length")) > maxBytes) throw tooLarge;
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, "missing-body", "Nothing was received.");
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw tooLarge;
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(request: Request, maxBytes = 16_384): Promise<Record<string, unknown>> {
  const bytes = await readBytes(request, maxBytes);
  try {
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* malformed request */ }
  throw new RequestError(400, "invalid-body", "Invalid request.");
}
