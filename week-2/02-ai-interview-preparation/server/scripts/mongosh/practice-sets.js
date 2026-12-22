// mongosh --quiet mongodb://127.0.0.1:27017/w2_interview_prep scripts/mongosh/practice-sets.js
// Every saved PracticeSet joined to its profile (oldest first).
print(`db: ${db.getName()}  practicesets: ${db.practicesets.countDocuments()}`);
db.practicesets
  .aggregate([
    { $sort: { createdAt: 1, _id: 1 } },
    { $lookup: { from: "interviewprofiles", localField: "profileId", foreignField: "_id", as: "profile" } },
    { $unwind: "$profile" },
  ])
  .forEach((s) => {
    print("------------------------------------------------------------");
    print(`_id: ${s._id}  createdAt: ${s.createdAt.toISOString()}`);
    print(`profileId: ${s.profileId}  (${s.profile.role}, ${s.profile.experienceLevel}, topics: ${s.profile.topics.join(", ")})`);
    print(`questionCount: ${s.questionCount}`);
    print("questionsText:");
    print(s.questionsText);
  });
