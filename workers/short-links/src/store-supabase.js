const TIMEOUT_MS = 4000;

export function createStore(env, fetchImpl = fetch) {
  async function rpc(name, args) {
    const response = await fetchImpl(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`store ${response.status}`);
    return response.json();
  }
  return {
    put: (id, payload, secretHash, ipKey) =>
      rpc("short_link_put", { p_id: id, p_payload: payload, p_secret_hash: secretHash, p_ip_key: ipKey }),
    delete: (id, secretHash, ipKey) =>
      rpc("short_link_delete", { p_id: id, p_secret_hash: secretHash, p_ip_key: ipKey }),
    resolve: (id) => rpc("short_link_resolve", { p_id: id }),
    status: () => rpc("short_link_status", {}),
  };
}
