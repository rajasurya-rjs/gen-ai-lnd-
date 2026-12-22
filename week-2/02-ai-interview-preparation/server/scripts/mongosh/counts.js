// mongosh --quiet mongodb://127.0.0.1:27017/w2_interview_prep scripts/mongosh/counts.js
const label = typeof LABEL === "string" ? LABEL : "counts";
print(`[${new Date().toISOString()}] ${label}`);
print(`  interviewprofiles: ${db.interviewprofiles.countDocuments()}`);
print(`  practicesets:      ${db.practicesets.countDocuments()}`);
print(`  answerreviews:     ${db.answerreviews.countDocuments()}`);
const last = (c) => db[c].find().sort({ createdAt: -1, _id: -1 }).limit(1).toArray()[0];
const ls = last("practicesets");
const lr = last("answerreviews");
print(`  newest practiceset: ${ls ? `${ls._id} at ${ls.createdAt.toISOString()}` : "none"}`);
print(`  newest answerreview: ${lr ? `${lr._id} at ${lr.createdAt.toISOString()}` : "none"}`);
