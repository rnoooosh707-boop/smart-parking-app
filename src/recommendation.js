// Schedule-based (context-aware) parking recommendation helpers.
//
// Classes are stored in the Firestore `classes` collection as
// { userId, subject, classTime, createdAt }, where `classTime` is the value of
// a `datetime-local` input (e.g. "2026-11-29T10:00", interpreted as local time).
// Parking holds are stored in `parkingSpaces`; a space is unavailable when its
// status is "Reserved" or "Arrived".

// Reservations are held for 30 minutes before automatic cancellation
// (see createReservation in App.jsx).
export const RESERVATION_HOLD_MINUTES = 30;

// Convert a stored classTime value into a Date, or null if it is unusable.
export function parseClassTime(value) {
  if (!value) return null;

  let date = null;

  if (typeof value === 'string' || typeof value === 'number') {
    date = new Date(value);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof value.toDate === 'function') {
    // Defensive: tolerate a Firestore Timestamp if one is ever stored.
    date = value.toDate();
  }

  return date && !Number.isNaN(date.getTime()) ? date : null;
}

// Return the earliest class whose start time is still in the future.
export function getNextUpcomingClass(classes, now = new Date()) {
  const nowMs = now.getTime();
  let next = null;

  for (const item of classes) {
    const start = parseClassTime(item.classTime);
    if (!start || start.getTime() <= nowMs) continue;

    if (!next || start.getTime() < next.start.getTime()) {
      next = { ...item, start };
    }
  }

  return next;
}

// Human-friendly "in 45 min" / "in 2 h 10 min" / "in 3 days".
export function formatTimeUntil(start, now = new Date()) {
  const totalMinutes = Math.max(
    1,
    Math.round((start.getTime() - now.getTime()) / 60000)
  );

  if (totalMinutes < 60) return `in ${totalMinutes} min`;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours < 24) {
    return minutes ? `in ${hours} h ${minutes} min` : `in ${hours} h`;
  }

  const days = Math.round(hours / 24);
  return days === 1 ? 'in 1 day' : `in ${days} days`;
}

export function formatClassStart(start) {
  return start.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// Build the recommendation shown on the Recommended Parking screen.
//
// - spots: ordered list of all parking space IDs (existing priority order)
// - occupied: IDs of spaces that are currently Reserved or Arrived
// - classes: the signed-in user's saved classes
export function buildRecommendation({ spots, occupied, classes, now = new Date() }) {
  const occupiedSet = new Set(occupied);
  const spot = spots.find((s) => !occupiedSet.has(s)) || null;
  const nextClass = getNextUpcomingClass(classes, now);

  if (!nextClass) {
    return {
      mode: 'fallback',
      spot,
      nextClass: null,
      reason: 'Suggested available space',
      fallbackMessage:
        classes.length === 0
          ? 'You have not added a class schedule yet. Add your classes to get parking recommendations timed to your next class.'
          : 'You have no upcoming classes in your schedule. Showing the first available space instead.',
      timingTip: '',
    };
  }

  const minutesUntil = (nextClass.start.getTime() - now.getTime()) / 60000;
  let timingTip;

  if (minutesUntil <= RESERVATION_HOLD_MINUTES) {
    timingTip =
      'Your class starts soon. Reserve now so the space is held while you arrive.';
  } else {
    timingTip = `Reservations are held for ${RESERVATION_HOLD_MINUTES} minutes, so reserve when you are about ${RESERVATION_HOLD_MINUTES} minutes away from campus before your class.`;
  }

  return {
    mode: 'schedule',
    spot,
    nextClass,
    reason: spot
      ? `Recommended because you have an upcoming class: ${nextClass.subject}.`
      : '',
    fallbackMessage: '',
    timingTip,
  };
}
