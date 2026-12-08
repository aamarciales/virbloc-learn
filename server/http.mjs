export async function readPayload(request, maxBytes = 48000) {
  const reader = request.body?.getReader();
  if (!reader) throw Error();
  let length = 0;
  const decoder = new TextDecoder();
  let result = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw Error();
    }
    result += decoder.decode(value, { stream: true });
  }
  return JSON.parse(result + decoder.decode());
}
export function reply(status, body) {
  const headers = {
    "Content-Type": "application/json; charset=UTF-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  return new Response(JSON.stringify(body), { status, headers });
}
