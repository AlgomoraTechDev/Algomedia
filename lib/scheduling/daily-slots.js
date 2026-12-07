function getLocalDateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function getTimeZoneOffset(target, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(target);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, Number(value)]),
  );
  return Date.UTC(
    values.year,
    values.month - 1,
    values.day,
    values.hour,
    values.minute,
    values.second,
  );
}

function localTimeToDate(year, month, day, time, timeZone) {
  const [hour, minute, second = "0"] = time.split(":");
  const localAsUtc = Date.UTC(
    year,
    month - 1,
    day,
    Number(hour),
    Number(minute),
    Number(second),
  );

  let timestamp = localAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const observedLocalAsUtc = getTimeZoneOffset(new Date(timestamp), timeZone);
    const adjustment = localAsUtc - observedLocalAsUtc;
    timestamp += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(timestamp);
}

export function getNextDailySlot(after, times, timeZone) {
  if (!Array.isArray(times) || times.length === 0) {
    throw new Error("Add at least one daily posting time.");
  }

  const sortedTimes = [...times].sort();
  const start = new Date(after);
  const localStart = getLocalDateParts(start, timeZone);
  const startDay = new Date(
    Date.UTC(
      Number(localStart.year),
      Number(localStart.month) - 1,
      Number(localStart.day),
    ),
  );

  for (let dayOffset = 0; dayOffset < 370; dayOffset += 1) {
    const day = new Date(startDay);
    day.setUTCDate(day.getUTCDate() + dayOffset);
    for (const time of sortedTimes) {
      const candidate = localTimeToDate(
        day.getUTCFullYear(),
        day.getUTCMonth() + 1,
        day.getUTCDate(),
        time,
        timeZone,
      );
      if (candidate > start) return candidate;
    }
  }

  throw new Error("Could not find the next posting time.");
}
