// The advertised preparation estimate is separate from the earliest request.
export const MIN_COLLECTION_MINUTES = 15;
const MIN_PREPARATION_MINUTES = 20;

export const defaultSiteSettings = {
  timezone: "Europe/London",

  ordering: {
    enabled: true,
    preparationMinutes: MIN_PREPARATION_MINUTES,
    closedMessage: "Online ordering is currently closed. Please order during opening hours.",
    days: {
      monday: { label: "Monday", open: "09:00", close: "17:00", lastOrder: "16:45" },
      tuesday: { label: "Tuesday", open: "09:00", close: "17:00", lastOrder: "16:45" },
      wednesday: { label: "Wednesday", open: "09:00", close: "17:00", lastOrder: "16:45" },
      thursday: { label: "Thursday", open: "09:00", close: "17:00", lastOrder: "16:45" },
      friday: { label: "Friday", open: "09:00", close: "17:00", lastOrder: "16:45" },
      saturday: { label: "Saturday", open: "09:00", close: "17:00", lastOrder: "16:45" },
      sunday: { label: "Sunday", open: "10:00", close: "15:00", lastOrder: "14:45" },
    },
  },

  services: {
    collection: true,
    delivery: false,
  },

  payments: {
    payOnCollection: true,
    stripe: true,
  },

  menuPrices: {},
  menuCustom: {
    hiddenItems: [],
    customItems: [],
  },
};

export let siteSettings = defaultSiteSettings;

export function setSiteSettings(nextSettings) {
  siteSettings = mergeSettings(defaultSiteSettings, nextSettings || {});
}

export function preparationMinutes(value) {
  const minutes = typeof value === "string" ? Number(value) : value;
  return Number.isInteger(minutes) && minutes >= MIN_PREPARATION_MINUTES && minutes <= 60
    ? minutes : MIN_PREPARATION_MINUTES;
}

export function mergeSettings(base, overrides) {
  const settings = mergeObjects(base, overrides);
  // Existing saved settings may still contain the old 15-minute estimate.
  if (settings.ordering) {
    settings.ordering = { ...settings.ordering, preparationMinutes: preparationMinutes(settings.ordering.preparationMinutes) };
  }
  return settings;
}

function mergeObjects(base, overrides) {
  const output = Array.isArray(base) ? [...base] : { ...base };

  Object.entries(overrides || {}).forEach(([key, value]) => {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      base &&
      typeof base[key] === "object" &&
      !Array.isArray(base[key])
    ) {
      output[key] = mergeObjects(base[key], value);
      return;
    }

    output[key] = value;
  });

  return output;
}

export const dayKeys = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function timeToMinutes(time) {
  const [hours, minutes] = String(time || "00:00")
    .split(":")
    .map((part) => Number(part));
  return hours * 60 + minutes;
}

// A minute-only collection time must never shorten the preparation period.
export function ceilToMinute(minutes, date) {
  return minutes + (date.getUTCSeconds() || date.getUTCMilliseconds() ? 1 : 0);
}

// One-off Café Elite closures. Match calendar days in London, not weekdays
// or the device's local timezone. No effect on future Christmases.
const holidayDates = ["2026-12-25", "2026-12-26", "2026-12-27", "2027-01-01"];
const christmasEve = { date: "2026-12-24", label: "Thursday", open: "09:00", close: "15:00", lastOrder: "14:45" };
const newYearsEve = { date: "2026-12-31", label: "Thursday", open: "09:00", close: "17:00", lastOrder: "16:45" };
const londonDateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
});
const holidayLabelFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric",
});

function londonDateKey(date) {
  const parts = Object.fromEntries(londonDateFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function isHolidayClosure(date = new Date()) {
  return holidayDates.includes(londonDateKey(date));
}

export function getHolidayClosingTime(date = new Date()) {
  return getHolidayHours(date)?.close ?? null;
}

export function getHolidayHours(date = new Date()) {
  const key = londonDateKey(date);
  const special = [christmasEve, newYearsEve].find(day => day.date === key);
  if (!special) return null;
  const { label, open, close, lastOrder } = special;
  return { label, open, close, lastOrder };
}

export function isOnlineOrderingHolidayClosure(date = new Date()) {
  return isHolidayClosure(date);
}

export function upcomingHolidayHoursNote(date = new Date()) {
  const notes = [];
  if (londonDateKey(date) <= christmasEve.date) {
    const label = holidayLabelFormat.format(new Date(`${christmasEve.date}T12:00:00Z`));
    notes.push(`${label}: open until ${christmasEve.close}.`);
  }
  const today = londonDateKey(date);
  if (today >= "2026-12-30" && today <= newYearsEve.date) {
    const label = holidayLabelFormat.format(new Date(`${newYearsEve.date}T12:00:00Z`));
    notes.push(`${label}: open 09:00–${newYearsEve.close}; online orders until ${newYearsEve.lastOrder}.`);
  }
  const closures = upcomingHolidayClosures(date);
  if (closures.length) notes.push(`Holiday closures: ${closures.join(", ")}.`);
  return notes.join(" ");
}

export function upcomingHolidayClosures(date = new Date()) {
  const today = londonDateKey(date);
  return holidayDates.filter(key => key >= today).map(key => holidayLabelFormat.format(new Date(`${key}T12:00:00Z`)));
}

export function getOrderingStatus(date = new Date(), settings = siteSettings) {
  if (isHolidayClosure(date)) {
    return { isOpen: false, message: "The café is closed today for the holidays. Online ordering is unavailable.", today: null };
  }
  if (!settings.ordering.enabled) {
    return {
      isOpen: false,
      message: settings.ordering.closedMessage,
      today: null,
    };
  }

  const weekday = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    timeZone: settings.timezone,
  })
    .format(date)
    .toLowerCase();
  const today = getHolidayHours(date) ?? settings.ordering.days[weekday];

  if (!today) {
    return {
      isOpen: false,
      message: "Online ordering is currently closed.",
      today: null,
    };
  }

  const currentTime = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: settings.timezone,
  }).format(date);

  const now = timeToMinutes(currentTime);
  const open = timeToMinutes(today.open);
  const lastOrder = timeToMinutes(today.lastOrder);

  if (now < open) {
    return {
      isOpen: false,
      message: `Online ordering opens today at ${today.open}.`,
      today,
    };
  }

  if (ceilToMinute(now, date) > lastOrder) {
    return {
      isOpen: false,
      message: `Online ordering is closed. Last orders today were at ${today.lastOrder}.`,
      today,
    };
  }

  return {
    isOpen: true,
    message: `Online ordering open until ${today.lastOrder}.`,
    today,
  };
}
