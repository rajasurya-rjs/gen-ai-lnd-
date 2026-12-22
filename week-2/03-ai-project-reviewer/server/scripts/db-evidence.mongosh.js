// mongosh script used for the db-*.txt evidence files:
//   mongosh --quiet mongodb://127.0.0.1:27017/w2_project_reviewer scripts/db-evidence.mongosh.js
// Prints counts, every submission's status and every review's lifecycle fields,
// showing that draftFeedback (AI) and finalFeedback (instructor) are stored separately.
const cut = (s, n = 160) => (s == null ? null : s.length > n ? `${s.slice(0, n).replace(/\n/g, " ")}... (${s.length} chars)` : s.replace(/\n/g, " "));

print(`database: ${db.getName()}   at: ${new Date().toISOString()}`);
print(`counts: rubrics=${db.rubrics.countDocuments()} submissions=${db.submissions.countDocuments()} reviews=${db.reviews.countDocuments()} (draft=${db.reviews.countDocuments({ status: "draft" })}, approved=${db.reviews.countDocuments({ status: "approved" })})`);

print("\n--- rubrics ---");
db.rubrics.find({}, { title: 1, "criteria.name": 1 }).forEach((r) => print(`${r._id}  ${r.title}  criteria=[${r.criteria.map((c) => c.name).join(", ")}]`));

print("\n--- submissions ---");
db.submissions.find().sort({ createdAt: 1 }).forEach((s) =>
  print(`${s._id}  status=${s.status.padEnd(8)} rubricId=${s.rubricId}  code=${s.codeExcerpt ? s.codeExcerpt.length + " chars" : "none"}  ${s.projectName}`)
);

print("\n--- reviews (lifecycle fields) ---");
db.reviews.find().sort({ createdAt: 1 }).forEach((r) => {
  const sub = db.submissions.findOne({ _id: r.submissionId }, { projectName: 1 });
  printjson({
    _id: r._id,
    submission: sub ? sub.projectName : String(r.submissionId),
    status: r.status,
    model: r.model,
    generationAttempts: r.generationAttempts,
    createdAt: r.createdAt,
    approvedAt: r.approvedAt,
    draftFeedback: cut(r.draftFeedback),
    finalFeedback_tail: r.finalFeedback == null ? null : `...${r.finalFeedback.slice(-170).replace(/\n/g, " ")}`,
    finalFeedback_equals_draft: r.finalFeedback == null ? null : r.finalFeedback === r.draftFeedback,
  });
});

print("\n--- indexes on reviews ---");
db.reviews.getIndexes().forEach((i) => print(`${i.name}  key=${JSON.stringify(i.key)}${i.unique ? "  unique" : ""}${i.partialFilterExpression ? "  partial=" + JSON.stringify(i.partialFilterExpression) : ""}`));
