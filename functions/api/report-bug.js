const marker = "tri100-functions-watch-2ecc22c-r1";

export function onRequest({ request }) {
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
  if (new URL(request.url).pathname !== "/api/report-bug") {
    return new Response(null, { status: 404, headers });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  return new Response(request.method === "HEAD" ? null : marker + "\n", {
    status: 200,
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8", "X-HPT-Tri100-Sentinel": marker },
  });
}
