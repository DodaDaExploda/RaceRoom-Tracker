export function jsonResponse(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  const responseHeaders = new Headers(headers);
  if (!responseHeaders.has('content-type')) {
    responseHeaders.set('content-type', 'application/json; charset=utf-8');
  }
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

export function errorResponse(message: string, status: number): Response {
  return jsonResponse({ ok: false, error: message }, status);
}
