
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return Response.json({ success: true, service: "randomize-deacons", status: "operational" });
    return Response.json({ success: false, error: "Not found" }, { status: 404 });
  }
};
