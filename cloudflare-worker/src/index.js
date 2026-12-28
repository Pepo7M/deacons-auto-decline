
const sanityFetch = async (env, query) => {
  const url = `https://i6xlhwxc.api.sanity.io/v2023-05-03/data/query/production?query=${encodeURIComponent(query)}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${env.SANITY_API_TOKEN}` } });
  if (!response.ok) throw new Error(`Sanity HTTP ${response.status}: ${await response.text()}`);
  return (await response.json()).result;
};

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
        // const [deacons, history, ranks, languages] = await Promise.all([
        //   sanityFetch(env, '*[_type=="deacons" && deaconRank->rankName != "Priest"] | order(deaconName asc){_id,deaconName,imageUrl,birthdate,phone,address,email,confessionFather,deaconRank->{_id,rankName},educationGrade->{_id,grade},readinglanguage->{_id,language},deaconRole->{_id,role},psalm,gospel}'),
        //   sanityFetch(env, '*[_type=="service" && defined(deaconName)]{_createdAt,serviceYear,deaconName,"deaconId":deacon._ref}'),
        //   sanityFetch(env, '*[_type=="rank"]{_id,rankName}'),
        //   sanityFetch(env, '*[_type=="languages"]{_id,language}')
        // ]);
        // return Response.json({
        //   success: true,
        //   counts: { deacons: deacons.length, history: history.length, ranks: ranks.length, languages: languages.length },
        //   deaconSamples: deacons.slice(0, 3).map(({ _id, deaconName, deaconRank, readinglanguage, psalm, gospel }) => ({ _id, deaconName, deaconRank, readinglanguage, psalm, gospel })),
        //   historySamples: history.slice(0, 3),
        //   ranks,
        //   languages
        // });
        const historyByYear = history.reduce((acc, item) => {
          const year = item.serviceYear || "Unknown";
          acc[year] = (acc[year] || 0) + 1;
          return acc;
        }, {});
        return Response.json({
          success: true,
          counts: {
            deacons: deacons.length,
            history: history.length,
            ranks: ranks.length,
            languages: languages.length,
          },
          historyDiagnostics: {
            byYear: historyByYear,
            missingDeaconIds: history.filter((x) => !x.deaconId).length,
            missingCreatedAt: history.filter((x) => !x._createdAt).length,
            uniqueDeaconIds: new Set(
              history.map((x) => x.deaconId).filter(Boolean),
            ).size,
          },
          deaconSamples: deacons
            .slice(0, 3)
            .map(
              ({
                _id,
                deaconName,
                deaconRank,
                readinglanguage,
                psalm,
                gospel,
              }) => ({
                _id,
                deaconName,
                deaconRank,
                readinglanguage,
                psalm,
                gospel,
              }),
            ),
          historySamples: history.slice(0, 3),
          ranks,
          languages,
        });
      } catch (error) {
        return Response.json({ success: false, error: error.message }, { status: 500 });
      }
    }
    return Response.json({ success: false, error: "Not found" }, { status: 404 });
  }
};
