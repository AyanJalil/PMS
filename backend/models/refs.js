const mongoose = require("mongoose");

const { Schema } = mongoose;

// Small copies of related records kept on the document that uses them
// ({ _id, name } of a user, patient details on a sale). They keep their
// original _id so the API can link to the full record, and they do not
// change if the original is edited later: an invoice shows the patient as
// they were when it was issued.
const userRef = new Schema({ _id: { type: Schema.Types.ObjectId, required: true }, name: String });

const patientRef = new Schema({
  _id: { type: Schema.Types.ObjectId, required: true },
  name: String,
  phone: String,
  identifier: String,
});

module.exports = { userRef, patientRef };
