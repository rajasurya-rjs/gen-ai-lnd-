// mongosh --quiet mongodb://127.0.0.1:27017/w2_interview_prep scripts/mongosh/reviews.js
// Every saved AnswerReview joined to its profile (newest first, as the API returns them).
print(`db: ${db.getName()}  answerreviews: ${db.answerreviews.countDocuments()}`);
db.answerreviews
  .aggregate([
    { $sort: { createdAt: -1, _id: -1 } },
    { $lookup: { from: "interviewprofiles", localField: "profileId", foreignField: "_id", as: "profile" } },
    { $unwind: "$profile" },
  ])
  .forEach((r) => {
    print("------------------------------------------------------------");
    print(`_id: ${r._id}  createdAt: ${r.createdAt.toISOString()}  rubric: ${r.rubric}  score: ${r.score}/10  verdict: ${r.verdict}`);
    print(`profile: ${r.profile.role} (${r.profile.experienceLevel})`);
    print(`question: ${r.question}`);
    print(`answer: ${r.answer.length > 160 ? r.answer.slice(0, 160) + `... (${r.answer.length} chars)` : r.answer}`);
    print("feedback:");
    print(r.feedback);
  });
