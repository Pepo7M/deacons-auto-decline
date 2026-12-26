
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return Response.json({ success: true, service: "randomize-deacons", status: "operational" });
    if (request.method === "POST" && url.pathname === "/test") {
      try {
        const { a, b } = await request.json();
        if (typeof a !== "number" || typeof b !== "number") return Response.json({ success: false, error: "Both a and b must be numbers" }, { status: 400 });
        return Response.json({ success: true, result: a + b, message: "Worker connection successful" });
      } catch { return Response.json({ success: false, error: "Invalid request" }, { status: 400 }); }
    }
    if (request.method === "GET" && url.pathname === "/sanity-test") {
      try {
        if (!env.SANITY_API_TOKEN) throw new Error("SANITY_API_TOKEN is missing");
        const query = encodeURIComponent('*[_type == "deacon"][0...5]{_id,deaconName,deaconRank,readinglanguage,psalm,gospel}');
        const response = await fetch(`https://i6xlhwxc.api.sanity.io/v2023-05-03/data/query/production?query=${query}`, { headers: { Authorization: `Bearer ${env.SANITY_API_TOKEN}` } });
        if (!response.ok) throw new Error(`Sanity returned HTTP ${response.status}`);
        const data = await response.json();
        return Response.json({ success: true, count: data.result.length, deacons: data.result });
      } catch (error) {
        return Response.json({ success: false, error: error.message }, { status: 500 });
      }
    }
    return Response.json({ success: false, error: "Not found" }, { status: 404 });
  }
};
