const { format, parseISO, differenceInCalendarDays, startOfDay, endOfDay } = require("date-fns");

// process.env.TZ is set to the pharmacy's timezone in app.js, so these are
// the pharmacy's local days.
const today = () => format(new Date(), "yyyy-MM-dd");
const localDay = (date) => format(new Date(date), "yyyy-MM-dd");
const daysUntil = (ymd, from = today()) => differenceInCalendarDays(parseISO(ymd), parseISO(from));

// A batch can be sold up to and including its expiry date.
const isExpired = (ymd) => ymd < today();

/** [start, end] Date range covering the local day(s) from..to (yyyy-MM-dd). */
const dayRange = (from, to = from) => [startOfDay(parseISO(from)), endOfDay(parseISO(to))];

module.exports = { today, localDay, daysUntil, isExpired, dayRange };
