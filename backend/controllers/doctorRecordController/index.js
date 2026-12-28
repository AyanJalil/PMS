const Sale = require("../../models/Sale");
const User = require("../../models/User");
const { invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { dayRange } = require("../../helpers/dates");
const { attachStock, summarizeSales } = require("../../helpers/doctorRecord");
const { objectId, str, validDate } = require("../../helpers/validate");

// GET /doctor-records?doctorId=&from=&to=
// The medicines sold on a doctor's prescriptions in a period, without patient
// details. A doctor always gets their own record; staff pick a doctor, or
// leave doctorId empty for every doctor.
exports.get = async (req, res) => {
  const isDoctor = req.user.role === "doctor";
  const from = validDate(req.query.from, "From");
  const to = validDate(req.query.to, "To");
  if (from > to) invalid("From date must be before To date");

  let doctor = null;
  const doctorId = isDoctor ? req.user.id : str(req.query.doctorId);
  if (doctorId) {
    doctor = await User.findById(objectId(doctorId, "Doctor")).lean();
    if (!doctor || doctor.role !== "doctor") notFound("Doctor");
  }

  const [start] = dayRange(from);
  const [, end] = dayRange(to);
  const sales = await Sale.find({
    createdAt: { $gte: start, $lte: end },
    "doctor._id": doctor ? doctor._id : { $exists: true, $ne: null },
  })
    .sort({ createdAt: -1 })
    .lean();

  const { lines, summary, totalUnits } = summarizeSales(sales, { isDoctor });
  await attachStock(summary);
  return ok(res, {
    doctor: doctor ? { _id: doctor._id, name: doctor.name } : null,
    from,
    to,
    salesCount: sales.length,
    totalUnits,
    summary,
    lines,
  });
};

module.exports = wrapAll(exports);
