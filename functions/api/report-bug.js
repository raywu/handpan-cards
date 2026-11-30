export function onRequest({ request }) {
  const { pathname } = new URL(request.url);
  if (pathname !== "/api/report-bug") return new Response(null, { status: 404 });
  if (request.method !== "GET") return new Response(null, {
    status: 405,
    headers: { Allow: "GET", "Cache-Control": "no-store" }
  });
  return new Response(null, {
    status: 204,
    headers: { "X-HPT-Tri100-Sentinel": "r1", "Cache-Control": "no-store" }
  });
}
