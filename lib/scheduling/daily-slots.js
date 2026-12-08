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

export function localDateTimeToDate(date, time, timeZone) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || "");
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time || "");
  if (!dateMatch || !timeMatch) {
    throw new Error("Provide a valid local date and time.");
  }

  const [, yearText, monthText, dayText] = dateMatch;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (
    year < 1000 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate()
  ) {
    throw new Error("Provide a valid local date and time.");
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new Error("The account time zone is invalid.");
  }

  const instant = localTimeToDate(year, month, day, time, timeZone);
  const observed = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  );
  if (
    Number(observed.year) !== year ||
    Number(observed.month) !== month ||
    Number(observed.day) !== day ||
    Number(observed.hour) !== Number(timeMatch[1]) ||
    Number(observed.minute) !== Number(timeMatch[2])
  ) {
    throw new Error("That local time does not exist because of a time-zone change.");
  }

  return instant;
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

export function getNextAvailableDailySlot(after, times, timeZone, occupiedSlots = []) {
  const occupied = new Set(
    [...occupiedSlots].map((slot) =>
      typeof slot === "number" ? slot : new Date(slot).getTime(),
    ),
  );
  let candidate = getNextDailySlot(after, times, timeZone);
  let checkedSlots = 0;

  while (occupied.has(candidate.getTime())) {
    if (checkedSlots >= occupied.size) {
      throw new Error("Could not find an available posting time.");
    }
    candidate = getNextDailySlot(candidate, times, timeZone);
    checkedSlots += 1;
  }

  return candidate;
}
