const Patient = require("../../models/Patient");
const Sale = require("../../models/Sale");
const { conflict, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { objectId, required, searchRegex, str } = require("../../helpers/validate");

const digits = (s) => s.replace(/\D/g, "");
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const readBody = (body) => {
  const name = required(body.name, "Patient name");
  const phone = required(body.phone, "Contact number");
  if (!/^[0-9+\-\s()]{7,20}$/.test(phone)) invalid("Contact number is not valid");
  return { name, phone, phoneDigits: digits(phone), identifier: str(body.identifier) };
};

const findDuplicate = (fields, exceptId) =>
  Patient.findOne({
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    $or: [
      { phoneDigits: fields.phoneDigits, name: new RegExp(`^${escapeRegex(fields.name)}$`, "i") },
      ...(fields.identifier ? [{ identifier: new RegExp(`^${escapeRegex(fields.identifier)}$`, "i") }] : []),
    ],
  }).lean();

exports.list = async (req, res) => {
  const rx = searchRegex(req.query.search);
  const q = str(req.query.search);
  const query = rx
    ? {
        $or: [
          { name: rx },
          { phone: rx },
          { identifier: rx },
          ...(digits(q).length >= 3 ? [{ phoneDigits: new RegExp(digits(q)) }] : []),
        ],
      }
    : {};
  return ok(res, await Patient.find(query).sort({ createdAt: -1 }).limit(200).lean());
};

exports.create = async (req, res) => {
  const fields = readBody(req.body);
  const dup = await findDuplicate(fields);
  if (dup) conflict(`Patient already exists: ${dup.name} (${dup.phone})`);
  return ok(res, await Patient.create(fields), "Patient added");
};

exports.update = async (req, res) => {
  const p = await Patient.findById(objectId(req.params.id, "Patient"));
  if (!p) notFound("Patient");
  const fields = readBody(req.body);
  const dup = await findDuplicate(fields, p._id);
  if (dup) conflict(`Another patient has these details: ${dup.name} (${dup.phone})`);
  p.set(fields);
  await p.save();
  return ok(res, p, "Patient updated");
};

exports.history = async (req, res) => {
  const id = objectId(req.params.id, "Patient");
  const patient = await Patient.findById(id).lean();
  if (!patient) notFound("Patient");
  const sales = await Sale.find({ "patient._id": id }).sort({ createdAt: -1 }).lean();
  return ok(res, { patient, sales });
};

module.exports = wrapAll(exports);
