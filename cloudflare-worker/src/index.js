
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return Response.json({ success: true, service: "randomize-deacons", status: "operational" });
    if (request.method === "POST" && url.pathname === "/test") {
      try {
        const { a, b } = await request.json();
        if (typeof a !== "number" || typeof b !== "number") return Response.json({ success: false, error: "Both a and b must be numbers" }, { status: 400 });
        return Response.json({ success: true, result: a + b, message: "Worker connection successful" });
      } catch {
        return Response.json({ success: false, error: "Invalid request" }, { status: 400 });
      }
    }
    return Response.json({ success: false, error: "Not found" }, { status: 404 });
  }
};
