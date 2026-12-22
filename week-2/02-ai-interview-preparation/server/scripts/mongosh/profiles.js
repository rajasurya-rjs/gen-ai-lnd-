// mongosh --quiet mongodb://127.0.0.1:27017/w2_interview_prep scripts/mongosh/profiles.js
print(`db: ${db.getName()}  interviewprofiles: ${db.interviewprofiles.countDocuments()}`);
db.interviewprofiles
  .find({}, { role: 1, experienceLevel: 1, topics: 1, createdAt: 1 })
  .sort({ createdAt: 1, _id: 1 })
  .forEach((p) => printjson(p));
