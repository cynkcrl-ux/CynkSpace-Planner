import { MAX_EVENTS } from './model.js';

export const MAX_ICS_BYTES = 5 * 1024 * 1024;
const MAX_STEPS_PER_EVENT = 25000;
const MAX_TOTAL_STEPS = 250000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const WEEK_STARTS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const SUPPORTED_FREQS = new Set(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);
const formatterCache = new Map();

function getZoneFormatter(zone) {
  if (formatterCache.has(zone)) return formatterCache.get(zone);
  let formatter = null;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
  } catch {
    // Some calendars use non-IANA time-zone names; fall back to device local time.
  }
  formatterCache.set(zone, formatter);
  return formatter;
}

function formattedParts(formatter, timestamp) {
  const parts = {};
  for (const part of formatter.formatToParts(new Date(timestamp))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return parts;
}

function unfold(text) {
  return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

function parseLine(line) {
  const separator = line.indexOf(':');
  if (separator < 0) return null;
  const left = line.slice(0, separator).split(';');
  const params = {};
  for (const part of left.slice(1)) {
    const split = part.indexOf('=');
    if (split > 0) params[part.slice(0, split).toUpperCase()] = part.slice(split + 1).replace(/^"|"$/g, '');
  }
  return { name: left[0].toUpperCase(), params, value: line.slice(separator + 1) };
}

function unescapeText(value) {
  return value.replace(/\\[nN]/g, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
}

function valueParts(value) {
  const match = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4] || 0),
    minute: Number(match[5] || 0),
    second: Number(match[6] || 0),
    utc: Boolean(match[7])
  };
}

function dateParts(timestamp, zone = '') {
  if (zone === 'UTC') {
    const date = new Date(timestamp);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds() };
  }
  const formatter = zone ? getZoneFormatter(zone) : null;
  if (formatter) return formattedParts(formatter, timestamp);
  const date = new Date(timestamp);
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds() };
}

function fromWallTime(value, zone = '') {
  const parts = typeof value === 'string' ? valueParts(value) : value;
  if (!parts) return null;
  if (parts.utc || zone === 'UTC') return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const formatter = zone ? getZoneFormatter(zone) : null;
  if (formatter) {
    const targetUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    let guess = targetUtc;
    for (let i = 0; i < 2; i++) {
      const zoned = formattedParts(formatter, guess);
      guess += targetUtc - Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, zoned.second);
    }
    return guess;
  }
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second).getTime();
}

function parseDuration(value) {
  const match = value.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return null;
  return (((Number(match[1] || 0) * 7 + Number(match[2] || 0)) * 24 + Number(match[3] || 0)) * 60 + Number(match[4] || 0)) * 60000 + Number(match[5] || 0) * 1000;
}

function parseRule(ruleText) {
  const rule = {};
  if (!ruleText) return rule;
  for (const part of ruleText.split(';')) {
    const separator = part.indexOf('=');
    if (separator > 0) rule[part.slice(0, separator).toUpperCase()] = part.slice(separator + 1).toUpperCase();
  }
  return rule;
}

function eventFromLines(lines) {
  const props = new Map();
  for (const raw of lines) {
    const item = parseLine(raw);
    if (!item) continue;
    const values = props.get(item.name);
    if (values) values.push(item);
    else props.set(item.name, [item]);
  }
  const first = name => props.get(name)?.[0];
  const startProp = first('DTSTART');
  if (!startProp) return null;
  const zone = startProp.value.endsWith('Z') ? 'UTC' : startProp.params.TZID || '';
  const wallStart = valueParts(startProp.value);
  const startAt = wallStart && fromWallTime(wallStart, zone);
  if (!startAt) return null;
  const allDay = startProp.params.VALUE === 'DATE' || !startProp.value.includes('T');
  const endProp = first('DTEND');
  const endZone = endProp?.value.endsWith('Z') ? 'UTC' : endProp?.params.TZID || zone;
  const rawEnd = endProp ? fromWallTime(endProp.value, endZone) : null;
  const duration = rawEnd && rawEnd > startAt ? rawEnd - startAt : parseDuration(first('DURATION')?.value || '') || (allDay ? 86400000 : 3600000);
  const rule = parseRule(first('RRULE')?.value || '');
  const untilText = rule.UNTIL;
  const until = untilText ? fromWallTime(untilText.length === 8 ? `${untilText}T235959` : untilText, untilText.endsWith('Z') ? 'UTC' : zone) : null;
  const exdates = new Set(
    (props.get('EXDATE') || []).flatMap(item =>
      item.value.split(',').map(value => fromWallTime(value, item.value.endsWith('Z') ? 'UTC' : item.params.TZID || zone)).filter(Boolean)
    )
  );
  const count = Number(rule.COUNT);
  return {
    uid: unescapeText(first('UID')?.value || `event-${startAt}`).slice(0, 160),
    title: (unescapeText(first('SUMMARY')?.value || 'Untitled commitment').trim() || 'Untitled commitment').slice(0, 120),
    startAt,
    duration,
    allDay,
    zone,
    wallStart,
    rule,
    until,
    count: Number.isFinite(count) && count > 0 ? Math.floor(count) : null,
    exdates
  };
}

function ordinal(parts) {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000);
}

function weekday(parts) {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

function weekOrdinal(parts, weekStart = 'MO') {
  const startDay = WEEK_STARTS[weekStart] ?? 1;
  return ordinal(parts) - ((weekday(parts) - startDay + 7) % 7);
}

function recurrenceMatches(event, parts) {
  const rule = event.rule;
  const frequency = rule.FREQ;
  if (!frequency) return true;
  const start = event.wallStart;
  const interval = Math.max(1, Math.floor(Number(rule.INTERVAL) || 1));
  const days = ordinal(parts) - ordinal(start);
  if (days < 0) return false;
  if (frequency === 'DAILY') return days % interval === 0;
  if (frequency === 'WEEKLY') {
    const weeks = weekOrdinal(parts, rule.WKST) - weekOrdinal(start, rule.WKST);
    const byDays = rule.BYDAY ? rule.BYDAY.split(',').map(value => value.slice(-2)) : [WEEKDAYS[weekday(start)]];
    return weeks >= 0 && weeks % interval === 0 && byDays.includes(WEEKDAYS[weekday(parts)]);
  }
  if (frequency === 'MONTHLY') {
    const months = (parts.year - start.year) * 12 + parts.month - start.month;
    const day = Number(rule.BYMONTHDAY) || start.day;
    return months >= 0 && months % interval === 0 && parts.day === day;
  }
  if (frequency === 'YEARLY') {
    const years = parts.year - start.year;
    const month = Number(rule.BYMONTH) || start.month;
    const day = Number(rule.BYMONTHDAY) || start.day;
    return years >= 0 && years % interval === 0 && parts.month === month && parts.day === day;
  }
  return false;
}

function expand(event, rangeStart, rangeEnd, budget) {
  if (!event.rule.FREQ || !SUPPORTED_FREQS.has(event.rule.FREQ)) {
    return event.startAt <= rangeEnd && event.startAt + event.duration >= rangeStart ? [event.startAt] : [];
  }
  const endParts = dateParts(rangeEnd, event.zone);
  const firstOrdinal = ordinal(event.wallStart);
  const lastOrdinal = ordinal(endParts);
  const results = [];
  let count = 0;
  for (let day = firstOrdinal, guard = 0; day <= lastOrdinal && guard < MAX_STEPS_PER_EVENT; day++, guard++) {
    if (++budget.steps > MAX_TOTAL_STEPS) {
      throw new Error('This calendar is too complex to expand safely. Try exporting a shorter date range.');
    }
    const date = new Date(day * 86400000);
    const parts = { ...event.wallStart, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
    const candidate = fromWallTime(parts, event.zone);
    if (candidate === null || candidate < event.startAt || !recurrenceMatches(event, parts)) continue;
    count++;
    if (event.count && count > event.count) break;
    if (event.until && candidate > event.until) break;
    if (event.exdates.has(candidate)) continue;
    if (candidate + event.duration >= rangeStart && candidate <= rangeEnd) results.push(candidate);
    if (results.length >= MAX_EVENTS) break;
  }
  return results;
}

export function parseIcs(text, now = new Date()) {
  const events = [];
  let current = null;
  for (const line of unfold(text)) {
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') current = [];
    else if (upper === 'END:VEVENT' && current) {
      const parsed = eventFromLines(current);
      if (parsed) events.push(parsed);
      current = null;
    } else if (current) current.push(line);
  }
  if (!events.length) throw new Error('No calendar events were found in this file.');
  const startDate = new Date(now);
  startDate.setDate(startDate.getDate() - 31);
  const endDate = new Date(now);
  endDate.setFullYear(endDate.getFullYear() + 2);
  const rangeStart = startDate.getTime();
  const rangeEnd = endDate.getTime();
  const budget = { steps: 0 };
  const seen = new Set();
  const output = [];
  for (const event of events) {
    for (const occurrence of expand(event, rangeStart, rangeEnd, budget)) {
      const id = `${event.uid}:${occurrence}`;
      if (seen.has(id)) continue;
      seen.add(id);
      output.push({
        id,
        uid: event.uid,
        title: event.title,
        startAt: occurrence,
        endAt: occurrence + event.duration,
        allDay: event.allDay,
        source: 'school'
      });
      if (output.length >= MAX_EVENTS) {
        throw new Error('This calendar contains more than 2,500 events in the import window. Try a shorter export.');
      }
    }
  }
  output.sort((a, b) => a.startAt - b.startAt);
  return output;
}
