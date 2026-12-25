import type { Direction } from '../types';

export interface ShuttleDeparture {
  /** 24-hour HH:MM in Malaysia Time (Asia/Kuala_Lumpur) */
  time: string;
  /** Optional route note (e.g. "One South only") */
  note?: string;
  /** Marked with ** in official Campus Connect schedule ("Limited space only") */
  limitedSpace?: boolean;
}

export interface StopShuttleSchedule {
  routeCode: string;
  routeName: string;
  passNote: string;
  /** Optional continuous peak loop window for to_apu (minutes since midnight) */
  peakLoopToApu?: {
    startMins: number;
    endMins: number;
    label: string;
  };
  to_apu: ShuttleDeparture[];
  from_apu: ShuttleDeparture[];
}

export const SCHEDULE_VERSION = 'Campus Connect · Effective 1 Dec 2026';
export const APSPACE_URL = 'https://apspace.apu.edu.my';

const d = (
  time: string,
  opts?: { note?: string; limitedSpace?: boolean }
): ShuttleDeparture => ({
  time,
  ...(opts?.note ? { note: opts.note } : {}),
  ...(opts?.limitedSpace ? { limitedSpace: true } : {}),
});

/**
 * Official APU Campus Connect Monday–Friday timetables (V1_20261201, effective 1 Dec 2026).
 * Keys match stop IDs in src/data/stops.ts.
 */
export const STOP_SHUTTLE_SCHEDULES: Record<string, StopShuttleSchedule> = {
  'lrt-bj': {
    routeCode: 'LRT',
    routeName: 'LRT Bukit Jalil',
    passNote: 'Free with Student ID',
    peakLoopToApu: {
      startMins: 7 * 60 + 30,
      endMins: 8 * 60 + 45,
      label: '7:30–8:45 AM',
    },
    to_apu: [
      '07:30',
      '08:45',
      '09:00',
      '09:10',
      '09:20',
      '09:30',
      '09:50',
      '10:00',
      '10:05',
      '10:10',
      '10:15',
      '10:30',
      '10:35',
      '10:45',
      '11:00',
      '11:05',
      '11:10',
      '11:25',
      '11:40',
      '12:10',
      '12:30',
      '12:45',
      '13:00',
      '13:15',
      '13:20',
      '13:25',
      '13:40',
      '14:10',
      '14:25',
      '14:40',
      '15:05',
      '15:20',
      '15:40',
      '15:55',
      '16:10',
      '16:25',
      '17:10',
      '17:20',
      '17:30',
      '18:20',
    ].map((t) => d(t)),
    from_apu: [
      ...[
        '10:35',
        '10:45',
        '11:30',
        '11:50',
        '12:10',
        '12:35',
        '12:50',
        '13:05',
        '13:10',
        '13:15',
        '13:30',
        '14:00',
        '14:15',
        '14:30',
        '14:45',
        '15:10',
        '15:20',
        '15:30',
        '15:45',
        '15:50',
        '16:00',
        '16:15',
        '16:30',
        '16:45',
        '16:50',
        '17:00',
        '17:10',
        '17:20',
        '17:30',
        '17:40',
        '18:00',
        '18:10',
        '18:15',
        '18:30',
        '18:40',
        '18:55',
        '19:15',
      ].map((t) => d(t)),
      d('20:45', { limitedSpace: true }),
      d('21:45', { limitedSpace: true }),
    ],
  },

  parkhill: {
    routeCode: 'PH',
    routeName: 'Parkhill',
    passNote: 'RM 70/mo Travel Pass',
    to_apu: ['07:45', '08:15', '08:45', '09:15', '10:15', '11:15', '13:45', '14:45'].map((t) =>
      d(t)
    ),
    from_apu: ['11:30', '13:30', '14:30', '16:15', '17:15', '18:15', '19:15'].map((t) => d(t)),
  },

  'fortune-park': {
    routeCode: 'F.PARK',
    routeName: 'Fortune Park / One South',
    passNote: 'RM 75/mo Travel Pass',
    to_apu: [
      d('08:00'),
      d('08:15'),
      d('08:30', { note: 'One South only' }),
      d('09:00', { note: 'One South only' }),
      d('09:15'),
      d('09:30', { note: 'One South only' }),
      d('10:00'),
      d('10:15'),
      d('10:30'),
      d('11:00'),
      d('11:30'),
      d('12:00'),
      d('13:30'),
      d('14:30'),
      d('15:30'),
      d('16:20'),
      d('16:40'),
      d('17:40'),
      d('18:10'),
    ],
    from_apu: [
      '10:30',
      '11:25',
      '12:20',
      '13:00',
      '13:15',
      '14:10',
      '15:00',
      '15:50',
      '16:00',
      '16:20',
      '16:55',
      '17:00',
      '17:30',
      '17:40',
      '18:00',
      '18:15',
      '18:40',
      '19:15',
    ].map((t) => d(t)),
  },

  'one-south': {
    routeCode: '1SOUTH',
    routeName: 'One South / Fortune Park',
    passNote: 'RM 75/mo Travel Pass',
    to_apu: [
      d('08:00'),
      d('08:15'),
      d('08:30', { note: 'One South direct' }),
      d('09:00', { note: 'One South direct' }),
      d('09:15'),
      d('09:30', { note: 'One South direct' }),
      d('10:00'),
      d('10:15'),
      d('10:30'),
      d('11:00'),
      d('11:30'),
      d('12:00'),
      d('13:30'),
      d('14:30'),
      d('15:30'),
      d('16:20'),
      d('16:40'),
      d('17:40'),
      d('18:10'),
    ],
    from_apu: [
      '10:30',
      '11:25',
      '12:20',
      '13:00',
      '13:15',
      '14:10',
      '15:00',
      '15:50',
      '16:00',
      '16:20',
      '16:55',
      '17:00',
      '17:30',
      '17:40',
      '18:00',
      '18:15',
      '18:40',
      '19:15',
    ].map((t) => d(t)),
  },

  cog: {
    routeCode: 'COG',
    routeName: 'City of Green',
    passNote: 'Residence Pass / RM 100/mo',
    to_apu: [
      '07:45',
      '08:20',
      '09:00',
      '09:45',
      '10:20',
      '11:00',
      '12:00',
      '13:00',
      '14:30',
      '15:00',
      '16:00',
    ].map((t) => d(t)),
    from_apu: [
      ...[
        '10:35',
        '11:30',
        '12:30',
        '13:00',
        '14:00',
        '14:30',
        '15:30',
        '16:00',
        '16:30',
        '17:40',
        '18:00',
        '18:40',
        '19:00',
      ].map((t) => d(t)),
      d('20:45', { limitedSpace: true }),
      d('21:45', { limitedSpace: true }),
    ],
  },
};

export function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function formatTime12h(hhmm: string): string {
  const [hRaw, mRaw] = hhmm.split(':').map(Number);
  const period = hRaw >= 12 ? 'PM' : 'AM';
  const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${h12}:${String(mRaw).padStart(2, '0')} ${period}`;
}

export function formatMinutesDelta(mins: number): string {
  if (mins <= 0) return 'now';
  if (mins < 60) return `in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `in ${hrs}h` : `in ${hrs}h ${rem}m`;
}

/** Extracts current day-of-week (0=Sun..6=Sat) and minutes since midnight in Malaysia Time (UTC+8). */
function getMalaysiaClock(now: Date): { dayOfWeek: number; minutesNow: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kuala_Lumpur',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  return {
    dayOfWeek: weekdayMap[weekdayStr] ?? 1,
    minutesNow: hour * 60 + minute,
  };
}

export interface LiveShuttleStatus {
  hasShuttleRoute: boolean;
  status: 'peak_loop' | 'upcoming' | 'done_for_day' | 'weekend' | 'no_route';
  headline: string;
  sublabel?: string;
  nextIndex: number;
  upcoming: ShuttleDeparture[];
  allDepartures: ShuttleDeparture[];
  schedule: StopShuttleSchedule | null;
}

export function getLiveShuttleStatus(
  stopId: string,
  direction: Direction,
  now: Date = new Date()
): LiveShuttleStatus {
  const schedule = STOP_SHUTTLE_SCHEDULES[stopId] ?? null;
  if (!schedule) {
    return {
      hasShuttleRoute: false,
      status: 'no_route',
      headline: 'No APU shuttle route here',
      nextIndex: -1,
      upcoming: [],
      allDepartures: [],
      schedule: null,
    };
  }

  const departures = schedule[direction];
  const { dayOfWeek, minutesNow } = getMalaysiaClock(now);
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

  if (isWeekend) {
    const first = departures[0];
    return {
      hasShuttleRoute: true,
      status: 'weekend',
      headline: first
        ? `No weekend shuttles · Next Mon ${formatTime12h(first.time)}`
        : 'No weekend shuttles (Mon–Fri only)',
      sublabel: 'Campus Connect runs Mon–Fri only',
      nextIndex: -1,
      upcoming: [],
      allDepartures: departures,
      schedule,
    };
  }

  // Morning continuous peak loop for Bukit Jalil LRT -> APU
  if (
    direction === 'to_apu' &&
    schedule.peakLoopToApu &&
    minutesNow >= schedule.peakLoopToApu.startMins &&
    minutesNow < schedule.peakLoopToApu.endMins
  ) {
    const afterPeak = departures.filter(
      (dep) => parseTimeToMinutes(dep.time) >= schedule.peakLoopToApu!.endMins
    );
    return {
      hasShuttleRoute: true,
      status: 'peak_loop',
      headline: `Peak continuous loop (${schedule.peakLoopToApu.label})`,
      sublabel: 'Buses depart continuously as soon as full',
      nextIndex: departures.findIndex(
        (dep) => parseTimeToMinutes(dep.time) >= schedule.peakLoopToApu!.endMins
      ),
      upcoming: afterPeak.slice(0, 3),
      allDepartures: departures,
      schedule,
    };
  }

  const nextIndex = departures.findIndex((dep) => parseTimeToMinutes(dep.time) >= minutesNow);

  if (nextIndex === -1) {
    const first = departures[0];
    const nextDayLabel = dayOfWeek === 5 ? 'Mon' : 'tomorrow';
    return {
      hasShuttleRoute: true,
      status: 'done_for_day',
      headline: first
        ? `Shuttles ended · Next ${nextDayLabel} ${formatTime12h(first.time)}`
        : 'No more shuttles today',
      sublabel: 'Great time to split a ride with co-riders',
      nextIndex: -1,
      upcoming: [],
      allDepartures: departures,
      schedule,
    };
  }

  const nextDep = departures[nextIndex];
  const deltaMins = parseTimeToMinutes(nextDep.time) - minutesNow;
  const noteSuffix = nextDep.note
    ? ` · ${nextDep.note}`
    : nextDep.limitedSpace
      ? ' · Limited space'
      : '';

  return {
    hasShuttleRoute: true,
    status: 'upcoming',
    headline:
      deltaMins === 0
        ? `Shuttle departing now (${formatTime12h(nextDep.time)})${noteSuffix}`
        : `Next shuttle ${formatMinutesDelta(deltaMins)} (${formatTime12h(nextDep.time)})${noteSuffix}`,
    nextIndex,
    upcoming: departures.slice(nextIndex, nextIndex + 4),
    allDepartures: departures,
    schedule,
  };
}
