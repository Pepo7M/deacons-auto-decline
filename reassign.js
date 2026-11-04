/**
 * AUTOMATED REASSIGNMENT SCRIPT
 * Global invitation rotation is based on each deacon's latest Sanity _createdAt
 * within the service season. Eligibility filters and the existing delivery flow
 * are preserved; no separate invitation-chain tracking is required.
 */

console.log("🔥 RUNNING ROOT reassign.js");

const admin = require("firebase-admin");
const { createClient } = require("@sanity/client");
const serviceAccount = require("./service-account.json");

admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();

const sanityClient = createClient({
  projectId: process.env.SANITY_PROJECT_ID,
  dataset: process.env.SANITY_DATASET,
  token: process.env.SANITY_WRITE_TOKEN,
  apiVersion: "2023-05-03",
  useCdn: false,
});

// Avoid selecting the same deacon more than once during this single run.
const assignedThisRun = new Set();

const getText = (item) => (item?.title || item?.name || item?.readingName || item?.label || item?.type || "").toString().toLowerCase();
const contains = (item, word) => getText(item).includes(word);

const getCapabilityRequirement = (reading, mainEvent) => {
  if ((mainEvent || "").trim().toLowerCase() !== "pascha") return null;
  if (contains(reading, "psalm")) return { type: "psalm", label: "Psalm-qualified" };
  if (contains(reading, "gospel")) return { type: "gospel", label: "Gospel-qualified" };
  return null;
};

const passesCapabilityRequirement = (deacon, requirement) => {
  if (!requirement) return true;
  if (requirement.type === "psalm") return !!deacon?.psalm;
  if (requirement.type === "gospel") return !!deacon?.gospel;
  return true;
};

const mergeEvent = (...strings) => {
  const seenWords = new Set();
  const resultPhrases = [];
  const isNumericPhrase = (phrase) => /\d/.test(phrase);
  strings.filter(Boolean).forEach((str) => str.split(" - ").map((p) => p.trim()).forEach((phrase) => {
    if (isNumericPhrase(phrase)) {
      if (!seenWords.has(phrase)) { resultPhrases.push(phrase); seenWords.add(phrase); }
      return;
    }
    const words = phrase.split(/\s+/);
    const newWords = words.filter((w) => !seenWords.has(w));
    if (newWords.length) { resultPhrases.push(newWords.join(" ")); newWords.forEach((w) => seenWords.add(w)); }
  }));
  return resultPhrases.join(" - ");
};

/**
 * Global rotation: candidates with no invitation this season go first, then
 * candidates whose most recent Sanity invitation (_createdAt) is oldest.
 * Rank filtering remains part of eligibility. Random ordering is not used.
 */
const getFinalDeaconsArray = (mainArray, history, selectedRanks) => {
  const isAny = selectedRanks.includes("Any");
  const eligible = isAny ? [...mainArray] : mainArray.filter((d) => selectedRanks.includes(d.deaconRank?.rankName));
  if (!eligible.length) return [];

  const statsByDeaconId = new Map();
  const statsByName = new Map();
  history.forEach((item) => {
    const timestamp = Date.parse(item._createdAt || "");
    if (!Number.isFinite(timestamp)) return;
    const key = item.deaconId || item.deaconName;
    if (!key) return;
    const previous = statsByDeaconId.get(key) || { latest: 0, count: 0 };
    statsByDeaconId.set(key, { latest: Math.max(previous.latest, timestamp), count: previous.count + 1 });
    if (item.deaconName) {
      const namePrevious = statsByName.get(item.deaconName) || { latest: 0, count: 0 };
      statsByName.set(item.deaconName, { latest: Math.max(namePrevious.latest, timestamp), count: namePrevious.count + 1 });
    }
  });

  const statsFor = (deacon) => statsByDeaconId.get(deacon._id) || statsByName.get(deacon.deaconName) || { latest: 0, count: 0 };
  return eligible.sort((a, b) => {
    const aStats = statsFor(a), bStats = statsFor(b);
    return aStats.latest - bStats.latest || aStats.count - bStats.count || String(a._id).localeCompare(String(b._id));
  });
};

const formatServiceDate = (dateString) => {
  if (!dateString) return "Date not specified";
  const date = new Date(`${dateString}T12:00:00`);
  return Number.isNaN(date.getTime()) ? dateString : date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
};

async function reassignDeacon(assignmentDoc) {
  const assignment = assignmentDoc.data();
  console.log("\n🔄 Reassigning service:", assignment.serviceId);

  const original = await sanityClient.fetch(
    `*[_type=="service" && _id==$id][0]{serviceDate,serviceDay,serviceMonth,serviceYear,mainEvent,subEvent,prayer,reading->{_id,readingName},language->{_id,language},deaconRank->{_id,rankName}}`,
    { id: assignment.serviceId }
  );
  if (!original) { console.log("❌ Original Sanity doc not found:", assignment.serviceId); return false; }

  const { serviceDate, serviceMonth, serviceYear, mainEvent, subEvent, prayer, reading, language, deaconRank } = original;
  const seasonYear = serviceYear ?? (serviceDate ? new Date(serviceDate).getFullYear() : null);
  if (seasonYear == null) { console.log("❌ Service year is missing; cannot apply season-based rotation."); return false; }

  const allDeacons = await sanityClient.fetch(`*[_type=="deacons"]{_id,deaconName,email,phone,psalm,gospel,readinglanguage->{language},deaconRank->{rankName},"rankId":deaconRank._ref}`);

  const isAltarService = (reading?.readingName || "").toLowerCase().includes("altar service");
  const capabilityRequirement = getCapabilityRequirement(reading, mainEvent);
  const ignoreLanguage = isAltarService || !!capabilityRequirement;
  const requiredLang = (language?.language || "").trim().toUpperCase();
  const eligibleByLanguage = ignoreLanguage ? allDeacons : allDeacons.filter((d) => (d.readinglanguage?.language || "").trim().toUpperCase() === requiredLang);
  const eligibleAfterCapability = eligibleByLanguage.filter((d) => passesCapabilityRequirement(d, capabilityRequirement));

  if (!eligibleAfterCapability.length) {
    console.log("❌ No deacons match language/capability filters:", JSON.stringify({ requiredLang: ignoreLanguage ? null : requiredLang, capability: capabilityRequirement?.label || null }));
    return false;
  }

  // Global rotation history is scoped to the season and uses Sanity creation time.
  const history = await sanityClient.fetch(
    `*[_type=="service" && serviceYear==$year && defined(deaconName)]{_createdAt,deaconName,"deaconId":deacon._ref}`,
    { year: seasonYear }
  );

  const nextList = getFinalDeaconsArray(eligibleAfterCapability, history, [deaconRank?.rankName || "Any"]);
  const nextDeacon = nextList.find((d) => !assignedThisRun.has(d._id));

  console.log("required language:", ignoreLanguage ? "IGNORED" : requiredLang);
  console.log("required capability:", capabilityRequirement?.label || "None");
  console.log("eligible ranks:", [...new Set(eligibleAfterCapability.map((d) => d.deaconRank?.rankName))]);

  if (!nextDeacon) {
    console.log("❌ No eligible replacement remains (all matching candidates were already used during this run).");
    return false;
  }
  assignedThisRun.add(nextDeacon._id);
  console.log("👉 Replacement selected:", nextDeacon.deaconName);

  const service = mergeEvent(mainEvent, subEvent, prayer);
  const newDoc = await sanityClient.create({
    _type: "service", serviceDate, serviceDay: new Date(serviceDate).toLocaleDateString("en-US", { weekday: "long" }), serviceMonth, serviceYear,
    mainEvent, subEvent, prayer,
    reading: { _ref: reading._id, _type: "reference" }, language: { _ref: language._id, _type: "reference" },
    deacon: { _ref: nextDeacon._id, _type: "reference" }, deaconName: nextDeacon.deaconName,
    deaconRank: { _ref: nextDeacon.rankId, _type: "reference" }, phone: nextDeacon.phone, email: nextDeacon.email,
    isAccepted: null, isRejected: null, noResponse: null, hasAttended: null, assignedBy: "Automatically Re-assigned"
  });
  console.log("🆕 New replacement Sanity doc:", newDoc._id);

  const userSnapshot = await db.collection("users").where("email", "==", (nextDeacon.email || "").toLowerCase()).limit(1).get();
  const expoPushToken = userSnapshot.empty ? null : (userSnapshot.docs[0].data().expoPushToken || null);
  const newFSId = `${newDoc._id}_${nextDeacon._id}`;
  await db.collection("ServiceAssignments").doc(newFSId).set({
    serviceId: newDoc._id, serviceDate, service, readingRefId: reading._id, languageRefId: language._id,
    rankFilter: deaconRank?.rankName || "Any", readingName: reading.readingName, deaconId: nextDeacon._id,
    deaconName: nextDeacon.deaconName, email: nextDeacon.email, expoPushToken, status: "pending",
    invitedAt: Date.now(), expiresAt: Date.now() + 24 * 60 * 60 * 1000, reassigned: false
  });
  console.log("📌 Firestore entry created:", newFSId);

  if (expoPushToken) {
    const pushResponse = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: expoPushToken, title: "✝️ New Service Assignment", body: `Service date: ${formatServiceDate(serviceDate)}\nReading: ${reading?.readingName || assignment.readingName || "Reading"}`, data: { screen: "Deacon", serviceId: newDoc._id, deaconName: nextDeacon.deaconName, serviceDate, readingName: reading?.readingName || assignment.readingName || "Reading" }, priority: "high", sound: "default" })
    });
    if (!pushResponse.ok) console.log("⚠️ Push request returned:", pushResponse.status);
    else console.log("📨 Push sent to:", nextDeacon.deaconName);
  }
  console.log("✅ Reassignment completed.");
  return true;
}

(async () => {
  console.log("⏳ Checking for expired and declined assignments...");
  const now = Date.now();
  const nowUTC = new Date();
  const todayUTC = `${nowUTC.getUTCFullYear()}-${String(nowUTC.getUTCMonth() + 1).padStart(2, "0")}-${String(nowUTC.getUTCDate()).padStart(2, "0")}`;
  console.log("🌍 UTC Today:", todayUTC);

  const expired = await db.collection("ServiceAssignments").where("status", "==", "pending").where("expiresAt", "<=", now).where("serviceDate", ">", todayUTC).get();
  const declined = await db.collection("ServiceAssignments").where("status", "==", "declined").where("reassigned", "==", false).where("serviceDate", ">", todayUTC).get();

  if (expired.empty && declined.empty) { console.log("✨ No assignments to process."); return; }
  console.log(`⚠ Found ${expired.size} expired, ${declined.size} declined assignments.`);

  for (const doc of expired.docs) {
    const assignment = doc.data();
    await doc.ref.update({ status: "declined", respondedAt: now, reassigned: false });
    await sanityClient.patch(assignment.serviceId).set({ noResponse: true }).commit();
    console.log(`📝 Sanity updated (auto-expired): ${assignment.serviceId}`);
    const succeeded = await reassignDeacon(doc);
    if (succeeded) await doc.ref.update({ reassigned: true });
    else console.log(`⚠️ Reassignment not completed; leaving ${doc.id} eligible for retry.`);
  }

  for (const doc of declined.docs) {
    console.log(`🙅 User-declined service: ${doc.data().serviceId}`);
    console.log("ℹ️ Sanity already updated by client.");
    const succeeded = await reassignDeacon(doc);
    if (succeeded) await doc.ref.update({ reassigned: true });
    else console.log(`⚠️ Reassignment not completed; leaving ${doc.id} eligible for retry.`);
  }

  console.log("🏁 All expired + declined assignments processed.");
})();
