const mongoose = require("mongoose");

// ==================== Counter Schema ====================
// Generic atomic sequence source (currently only "employeeId") - a single
// findOneAndUpdate($inc) per acquisition, safe under concurrent requests.

const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
});

const Counter = mongoose.model("Counter", counterSchema);

module.exports = Counter;
