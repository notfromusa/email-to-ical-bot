/**
 * Interactive date & time schedule picker, weekday preview, and sanity-check helpers
 * for the Event Preview & Edit modal section.
 */

import { formatDuration, isSameDay } from './calendar.js';
import { escapeHtml } from './ics.js';

const ICON_ALERT_TRIANGLE = '<svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';
const ICON_CHEVRON_LEFT = '<svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>';
const ICON_CHEVRON_RIGHT = '<svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>';

const WEEKDAY_HEADERS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const DEFAULT_DURATION_MS = 60 * 60 * 1000;

let startDate = null;
let endDate = null;
let startHasTz = false;
let endHasTz = false;
let lastValidDurationMs = DEFAULT_DURATION_MS;
let openPopover = null;
let calendarViewYear = new Date().getFullYear();
let calendarViewMonth = new Date().getMonth();
let changeHandler = () => { };
let initialized = false;

/**
 * Validate Gregorian calendar components without rollover.
 * @param {number} year Full year.
 * @param {number} month 1-based month (1..12).
 * @param {number} day Day of month (1..31).
 * @param {number} hour Hour (0..23).
 * @param {number} minute Minute (0..59).
 * @param {number} second Second (0..59).
 * @returns {boolean} True when all date/time components are valid.
 */
function isValidCalendarComponents(year, month, day, hour, minute, second) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return false;
    const probe = new Date(Date.UTC(year, month - 1, day));
    return (
        probe.getUTCFullYear() === year &&
        probe.getUTCMonth() === month - 1 &&
        probe.getUTCDate() === day
    );
}

/**
 * Parse an ISO-8601, space-separated, or date-only string into `{ date, hasTimezone }`.
 * Rejects impossible calendar dates such as `2026-02-30`.
 * @param {string|null|undefined} value Raw datetime string.
 * @returns {{date: Date, hasTimezone: boolean}|null}
 */
export function parseIsoDateTime(value) {
    if (!value || typeof value !== 'string') return null;
    const text = value.trim();
    if (!text) return null;

    const dateOnlyMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
        const year = Number(dateOnlyMatch[1]);
        const month = Number(dateOnlyMatch[2]);
        const day = Number(dateOnlyMatch[3]);
        if (!isValidCalendarComponents(year, month, day, 9, 0, 0)) return null;
        return {
            date: new Date(year, month - 1, day, 9, 0, 0, 0),
            hasTimezone: false,
        };
    }

    const dtMatch = text.match(
        /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i,
    );
    if (dtMatch) {
        const year = Number(dtMatch[1]);
        const month = Number(dtMatch[2]);
        const day = Number(dtMatch[3]);
        const hour = Number(dtMatch[4]);
        const minute = Number(dtMatch[5]);
        const second = Number(dtMatch[6] || '0');
        const tzSuffix = dtMatch[7] || '';

        if (!isValidCalendarComponents(year, month, day, hour, minute, second)) {
            return null;
        }

        if (tzSuffix) {
            const normalizedTz = tzSuffix.length === 5 && !tzSuffix.includes(':')
                ? `${tzSuffix.slice(0, 3)}:${tzSuffix.slice(3)}`
                : tzSuffix.toUpperCase();
            const iso = `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}T${dtMatch[4]}:${dtMatch[5]}:${String(second).padStart(2, '0')}${normalizedTz}`;
            const parsed = new Date(iso);
            if (Number.isNaN(parsed.getTime())) return null;
            return { date: parsed, hasTimezone: true };
        }

        const localDate = new Date(year, month - 1, day, hour, minute, second, 0);
        if (Number.isNaN(localDate.getTime())) return null;
        return { date: localDate, hasTimezone: false };
    }

    const hasTimezone = /(Z|[+-]\d{2}:?\d{2})$/i.test(text);
    const fallback = new Date(text);
    if (Number.isNaN(fallback.getTime())) return null;
    return { date: fallback, hasTimezone };
}

/**
 * Format a `Date` as an ISO-8601 local timestamp (`YYYY-MM-DDTHH:MM:00`),
 * optionally appending the local offset at that specific date (`±HH:MM`).
 * @param {Date|null|undefined} date Input `Date`.
 * @param {boolean} [includeOffset=false] Append local UTC offset for the date.
 * @returns {string} Formatted ISO string, or `''` if invalid.
 */
export function formatDateToIso(date, includeOffset = false) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
    if (!includeOffset) return base;

    const offsetMinutes = -date.getTimezoneOffset();
    const sign = offsetMinutes >= 0 ? '+' : '-';
    const absMinutes = Math.abs(offsetMinutes);
    const offHours = pad(Math.floor(absMinutes / 60));
    const offMins = pad(absMinutes % 60);
    return `${base}${sign}${offHours}:${offMins}`;
}

/**
 * Parse flexible 24-hour user time input (`14:30`, `9:5`, `14.30`, `1430`, `930`, `9`).
 * @param {string|null|undefined} value Raw time string.
 * @returns {{hours: number, minutes: number}|null}
 */
export function parseTimeInput(value) {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    if (!text) return null;

    let hours = null;
    let minutes = null;

    const sepMatch = text.match(/^(\d{1,2})[:.](\d{1,2})$/);
    if (sepMatch) {
        hours = Number(sepMatch[1]);
        minutes = Number(sepMatch[2]);
    } else if (/^\d{4}$/.test(text)) {
        hours = Number(text.slice(0, 2));
        minutes = Number(text.slice(2, 4));
    } else if (/^\d{3}$/.test(text)) {
        hours = Number(text.slice(0, 1));
        minutes = Number(text.slice(1, 3));
    } else if (/^\d{1,2}$/.test(text)) {
        hours = Number(text);
        minutes = 0;
    } else {
        return null;
    }

    if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return { hours, minutes };
}

/**
 * Format a `Date` as 24-hour `HH:MM`.
 * @param {Date|null|undefined} date Input `Date`.
 * @returns {string} Zero-padded `HH:MM` or `''` if invalid.
 */
export function formatTimeHHMM(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Format a concise human-readable date label with short weekday (e.g., `Fri, Nov 27, 2026`).
 * @param {Date|null|undefined} date Input `Date`.
 * @returns {string}
 */
export function formatTriggerDate(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
}

/**
 * Extract weekday names and weekend classification for a `Date`.
 * @param {Date|null|undefined} date Input `Date`.
 * @returns {{short: string, long: string, isWeekend: boolean}|null}
 */
export function getWeekdayInfo(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
    const dayIdx = date.getDay();
    return {
        short: date.toLocaleDateString('en-US', { weekday: 'short' }),
        long: date.toLocaleDateString('en-US', { weekday: 'long' }),
        isWeekend: dayIdx === 0 || dayIdx === 6,
    };
}

/**
 * Describe a date relative to `now` using calendar-day midnight difference.
 * @param {Date|null|undefined} date Target `Date`.
 * @param {Date} [now=new Date()] Reference `Date`.
 * @returns {string}
 */
export function formatRelativeDayHint(date, now = new Date()) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
    const dateMid = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const nowMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((dateMid.getTime() - nowMid.getTime()) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Tomorrow';
    if (diffDays === -1) return 'Yesterday';
    if (diffDays > 1) return `In ${diffDays} days`;
    return `${Math.abs(diffDays)} days ago`;
}

/**
 * Shift a `Date` by `deltaDays` calendar days while preserving local wall-clock time across DST.
 * @param {Date} date Source `Date`.
 * @param {number} deltaDays Integer day offset (e.g. `-1`, `1`).
 * @returns {Date}
 */
export function shiftDateByDays(date, deltaDays) {
    return new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate() + deltaDays,
        date.getHours(),
        date.getMinutes(),
        0,
        0,
    );
}

/**
 * Compute an end `Date` by adding `minutes` to `startDate`.
 * @param {Date} startDate Start `Date`.
 * @param {number} minutes Duration in minutes.
 * @returns {Date}
 */
export function applyDurationMinutes(startDate, minutes) {
    return new Date(startDate.getTime() + minutes * 60 * 1000);
}

/**
 * Build Monday-first calendar month cells (35 or 42 entries) for rendering a month grid.
 * @param {number} year Full year.
 * @param {number} month 0-based month index (0..11).
 * @returns {Array<{date: Date, isCurrentMonth: boolean, isWeekend: boolean}>}
 */
export function getCalendarMonthDays(year, month) {
    const firstDay = new Date(year, month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    const gridStart = new Date(year, month, 1 - startOffset);

    const cells = [];
    for (let i = 0; i < totalCells; i++) {
        const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const dayIdx = cellDate.getDay();
        cells.push({
            date: cellDate,
            isCurrentMonth: cellDate.getMonth() === month,
            isWeekend: dayIdx === 0 || dayIdx === 6,
        });
    }
    return cells;
}

/**
 * Build a live schedule summary with weekday preview, duration, relative day, and sanity flags.
 * @param {Date|null|undefined} start Start `Date`.
 * @param {Date|null|undefined} end End `Date`.
 * @param {Date} [now=new Date()] Current reference timestamp.
 * @returns {{valid: boolean, invalidRange: boolean, isPast: boolean, isWeekend: boolean, isMultiDay: boolean, durationMinutes: number|null, durationLabel: string, weekdayLabel: string, relativeLabel: string, rangeText: string}}
 */
export function buildScheduleSummary(start, end, now = new Date()) {
    if (
        !(start instanceof Date) || Number.isNaN(start.getTime()) ||
        !(end instanceof Date) || Number.isNaN(end.getTime())
    ) {
        return {
            valid: false,
            invalidRange: false,
            isPast: false,
            isWeekend: false,
            isMultiDay: false,
            durationMinutes: null,
            durationLabel: '',
            weekdayLabel: '—',
            relativeLabel: '',
            rangeText: 'Select start and end date/time',
        };
    }

    const diffMs = end.getTime() - start.getTime();
    const invalidRange = diffMs <= 0;
    const durationMinutes = invalidRange ? null : Math.round(diffMs / 60000);
    const durationLabel = invalidRange ? '' : formatDuration(start, end);
    const isMultiDay = !isSameDay(start, end);
    const isPast = start.getTime() < now.getTime();
    const startWd = getWeekdayInfo(start);
    const endWd = getWeekdayInfo(end);
    const isWeekend = Boolean(startWd?.isWeekend);
    const weekdayLabel = isMultiDay && startWd && endWd
        ? `${startWd.short} → ${endWd.short}`
        : (startWd?.long || '—');
    const relativeLabel = formatRelativeDayHint(start, now);

    const startDateStr = start.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
    const rangeText = isMultiDay
        ? `${startDateStr} ${formatTimeHHMM(start)} → ${formatTriggerDate(end)} ${formatTimeHHMM(end)}`
        : `${startDateStr} · ${formatTimeHHMM(start)} – ${formatTimeHHMM(end)}`;

    return {
        valid: !invalidRange,
        invalidRange,
        isPast,
        isWeekend,
        isMultiDay,
        durationMinutes,
        durationLabel,
        weekdayLabel,
        relativeLabel,
        rangeText,
    };
}

function getEndpointElements(endpoint) {
    const isStart = endpoint === 'start';
    return {
        rawInput: document.getElementById(isStart ? 'edit-event-start' : 'edit-event-end'),
        dateBtn: document.getElementById(isStart ? 'edit-start-date-btn' : 'edit-end-date-btn'),
        dateLabel: document.getElementById(isStart ? 'edit-start-date-label' : 'edit-end-date-label'),
        weekdayBadge: document.getElementById(isStart ? 'edit-start-weekday' : 'edit-end-weekday'),
        timeInput: document.getElementById(isStart ? 'edit-start-time' : 'edit-end-time'),
        timeGroup: document.getElementById(isStart ? 'edit-start-time' : 'edit-end-time')?.closest('.dt-time-group') || null,
        container: document.querySelector(`.dt-endpoint[data-endpoint="${endpoint}"]`),
    };
}

function formatIsoDayKey(date) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function writeIsoInputsFromState() {
    const startRaw = document.getElementById('edit-event-start');
    const endRaw = document.getElementById('edit-event-end');
    if (startRaw && startDate) {
        startRaw.value = formatDateToIso(startDate, startHasTz);
    }
    if (endRaw && endDate) {
        endRaw.value = formatDateToIso(endDate, endHasTz);
    }
}

function updateEndpointUI(endpoint, date) {
    const { dateLabel, weekdayBadge, timeInput, timeGroup } = getEndpointElements(endpoint);
    if (dateLabel) {
        dateLabel.textContent = date ? formatTriggerDate(date) : 'Pick date';
    }
    if (weekdayBadge) {
        const wd = getWeekdayInfo(date);
        weekdayBadge.textContent = wd ? wd.long : '—';
        weekdayBadge.classList.remove('is-weekday', 'is-weekend');
        if (wd) {
            weekdayBadge.classList.add(wd.isWeekend ? 'is-weekend' : 'is-weekday');
        }
    }
    if (timeInput && document.activeElement !== timeInput) {
        timeInput.value = date ? formatTimeHHMM(date) : '';
        if (timeGroup) timeGroup.classList.remove('is-invalid');
    }
}

function renderScheduleUI() {
    updateEndpointUI('start', startDate);
    updateEndpointUI('end', endDate);

    const summary = buildScheduleSummary(startDate, endDate);
    const summaryBar = document.getElementById('dt-schedule-summary');
    const weekdayEl = document.getElementById('dt-summary-weekday');
    const textEl = document.getElementById('dt-summary-text');
    const badgesEl = document.getElementById('dt-summary-badges');
    const endContainer = document.querySelector('.dt-endpoint[data-endpoint="end"]');

    if (weekdayEl) {
        weekdayEl.textContent = summary.weekdayLabel;
        weekdayEl.classList.toggle('is-weekend', summary.isWeekend);
    }
    if (textEl) {
        textEl.textContent = summary.rangeText;
    }
    if (summaryBar) {
        summaryBar.classList.toggle('is-invalid', summary.invalidRange);
        summaryBar.classList.toggle('is-warn', !summary.invalidRange && (summary.isPast || summary.isWeekend));
    }
    if (endContainer) {
        endContainer.classList.toggle('is-invalid', summary.invalidRange);
    }

    if (badgesEl) {
        const badges = [];
        if (summary.durationLabel) {
            badges.push(`<span class="dt-badge dt-badge--duration">${escapeHtml(summary.durationLabel)}</span>`);
        }
        if (summary.relativeLabel) {
            badges.push(`<span class="dt-badge dt-badge--relative">${escapeHtml(summary.relativeLabel)}</span>`);
        }
        if (summary.isWeekend) {
            badges.push('<span class="dt-badge dt-badge--weekend">Weekend</span>');
        }
        if (summary.isPast) {
            badges.push(`<span class="dt-badge dt-badge--warn">${ICON_ALERT_TRIANGLE}<span>Past date</span></span>`);
        }
        if (summary.invalidRange) {
            badges.push(`<span class="dt-badge dt-badge--error">${ICON_ALERT_TRIANGLE}<span>End must be after start</span></span>`);
        }
        badgesEl.innerHTML = badges.join('');
    }

    document.querySelectorAll('.dt-duration-chip[data-duration-minutes]').forEach(chip => {
        const mins = Number(chip.dataset.durationMinutes);
        const active = summary.valid && summary.durationMinutes === mins;
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function renderCalendarPopover() {
    const popover = document.getElementById('dt-calendar-popover');
    if (!popover || !openPopover || openPopover.kind !== 'calendar') return;

    const endpoint = openPopover.endpoint;
    const selectedDate = endpoint === 'start' ? startDate : endDate;
    const otherDate = endpoint === 'start' ? endDate : startDate;
    const today = new Date();
    const monthLabel = new Date(calendarViewYear, calendarViewMonth, 1).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
    });
    const cells = getCalendarMonthDays(calendarViewYear, calendarViewMonth);

    const headerCells = WEEKDAY_HEADERS.map((label, idx) => {
        const isWknd = idx >= 5;
        return `<div class="dt-cal-weekday${isWknd ? ' is-weekend' : ''}">${label}</div>`;
    }).join('');

    const dayCells = cells.map(cell => {
        const d = cell.date;
        const isoDay = formatIsoDayKey(d);
        const classes = ['dt-day-btn'];
        if (!cell.isCurrentMonth) classes.push('is-other-month');
        if (cell.isWeekend) classes.push('is-weekend');
        if (isSameDay(d, today)) classes.push('is-today');
        if (selectedDate && isSameDay(d, selectedDate)) classes.push('is-selected');
        if (otherDate && isSameDay(d, otherDate) && (!selectedDate || !isSameDay(selectedDate, otherDate))) {
            classes.push('is-range-peer');
        }
        const label = d.toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
            year: 'numeric',
        });
        return `<button type="button" class="${classes.join(' ')}" data-iso-date="${isoDay}" aria-label="${escapeHtml(label)}">${d.getDate()}</button>`;
    }).join('');

    popover.innerHTML = `
        <div class="dt-cal-header">
            <button type="button" class="dt-cal-nav-btn" data-cal-nav="-1" aria-label="Previous month">${ICON_CHEVRON_LEFT}</button>
            <span class="dt-cal-month-label">${escapeHtml(monthLabel)}</span>
            <button type="button" class="dt-cal-nav-btn" data-cal-nav="1" aria-label="Next month">${ICON_CHEVRON_RIGHT}</button>
        </div>
        <div class="dt-cal-weekdays">${headerCells}</div>
        <div class="dt-cal-grid">${dayCells}</div>
        <div class="dt-cal-footer">
            <button type="button" class="dt-cal-today-btn" data-cal-action="today">Jump to Today</button>
        </div>
    `;
}

function renderTimePopover() {
    const popover = document.getElementById('dt-time-popover');
    if (!popover || !openPopover || openPopover.kind !== 'time') return;

    const endpoint = openPopover.endpoint;
    const activeDate = endpoint === 'start' ? startDate : endDate;
    const selectedHHMM = activeDate ? formatTimeHHMM(activeDate) : '';
    const showEndDurations = endpoint === 'end' && startDate && endDate && isSameDay(startDate, endDate);
    const startMins = startDate ? (startDate.getHours() * 60 + startDate.getMinutes()) : null;

    const slots = [];
    for (let totalMins = 0; totalMins < 24 * 60; totalMins += 15) {
        const hours = Math.floor(totalMins / 60);
        const minutes = totalMins % 60;
        const hhmm = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        const isSelected = hhmm === selectedHHMM;
        const isBeforeStart = showEndDurations && startMins !== null && totalMins <= startMins;

        let durationHtml = '';
        if (showEndDurations && startMins !== null && totalMins > startMins) {
            const diffMins = totalMins - startMins;
            const slotEnd = applyDurationMinutes(startDate, diffMins);
            const durText = formatDuration(startDate, slotEnd);
            if (durText) {
                durationHtml = `<span class="dt-time-option__dur">${escapeHtml(durText)}</span>`;
            }
        }

        const classes = ['dt-time-option'];
        if (isSelected) classes.push('is-selected');
        if (isBeforeStart) classes.push('is-before-start');

        slots.push(
            `<button type="button" class="${classes.join(' ')}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-hours="${hours}" data-minutes="${minutes}"><span>${hhmm}</span>${durationHtml}</button>`,
        );
    }

    popover.innerHTML = `<div class="dt-time-list">${slots.join('')}</div>`;

    const listEl = popover.querySelector('.dt-time-list');
    if (listEl) {
        const target = listEl.querySelector('.dt-time-option.is-selected') ||
            listEl.querySelector('[data-hours="9"][data-minutes="0"]');
        if (target) {
            const targetTop = target.offsetTop - (listEl.clientHeight / 2) + (target.offsetHeight / 2);
            listEl.scrollTop = Math.max(0, targetTop);
        }
    }
}

function openDateTimePopover(kind, endpoint) {
    if (
        openPopover &&
        openPopover.kind === kind &&
        openPopover.endpoint === endpoint &&
        kind === 'calendar'
    ) {
        closeOpenDateTimePopover();
        return;
    }

    closeOpenDateTimePopover();

    const anchorContainer = document.querySelector(`.dt-endpoint[data-endpoint="${endpoint}"]`);
    const popoverId = kind === 'calendar' ? 'dt-calendar-popover' : 'dt-time-popover';
    const popover = document.getElementById(popoverId);
    if (!anchorContainer || !popover) return;

    openPopover = { kind, endpoint };
    anchorContainer.appendChild(popover);

    if (kind === 'calendar') {
        const baseDate = (endpoint === 'start' ? startDate : endDate) || startDate || new Date();
        calendarViewYear = baseDate.getFullYear();
        calendarViewMonth = baseDate.getMonth();
        popover.classList.toggle('dt-popover--align-end', endpoint === 'end');
        renderCalendarPopover();
        const { dateBtn } = getEndpointElements(endpoint);
        if (dateBtn) dateBtn.setAttribute('aria-expanded', 'true');
    } else {
        renderTimePopover();
        const { timeInput } = getEndpointElements(endpoint);
        if (timeInput) timeInput.setAttribute('aria-expanded', 'true');
    }

    popover.classList.add('is-open');
    popover.setAttribute('aria-hidden', 'false');
}

function commitEndpointDate(endpoint, nextDate, { shiftEnd = true } = {}) {
    if (endpoint === 'start') {
        startDate = nextDate;
        if (shiftEnd && lastValidDurationMs > 0) {
            endDate = new Date(nextDate.getTime() + lastValidDurationMs);
        }
    } else {
        endDate = nextDate;
        if (startDate && endDate.getTime() > startDate.getTime()) {
            lastValidDurationMs = endDate.getTime() - startDate.getTime();
        }
    }
    writeIsoInputsFromState();
    renderScheduleUI();
    changeHandler();
}

function commitTimeSelection(endpoint, hours, minutes, { shiftEnd = true } = {}) {
    const current = (endpoint === 'start' ? startDate : endDate) ||
        (endpoint === 'end' && startDate ? new Date(startDate.getTime()) : new Date());
    const nextDate = new Date(
        current.getFullYear(),
        current.getMonth(),
        current.getDate(),
        hours,
        minutes,
        0,
        0,
    );
    commitEndpointDate(endpoint, nextDate, { shiftEnd });
}

function stepEndpointByDays(endpoint, deltaDays) {
    const base = (endpoint === 'start' ? startDate : endDate) || startDate || new Date();
    const shifted = shiftDateByDays(base, deltaDays);
    commitEndpointDate(endpoint, shifted, { shiftEnd: endpoint === 'start' });
}

function handleTimeFieldInput(endpoint, rawValue) {
    const { timeGroup } = getEndpointElements(endpoint);
    const parsed = parseTimeInput(rawValue);
    if (!parsed) {
        if (timeGroup) {
            timeGroup.classList.toggle('is-invalid', rawValue.trim().length > 0);
        }
        return;
    }
    if (timeGroup) timeGroup.classList.remove('is-invalid');
    commitTimeSelection(endpoint, parsed.hours, parsed.minutes, { shiftEnd: endpoint === 'start' });
    if (openPopover && openPopover.kind === 'time' && openPopover.endpoint === endpoint) {
        renderTimePopover();
    }
}

function handleTimeFieldBlur(endpoint) {
    const { timeInput, timeGroup } = getEndpointElements(endpoint);
    if (!timeInput) return;
    const parsed = parseTimeInput(timeInput.value);
    if (parsed) {
        commitTimeSelection(endpoint, parsed.hours, parsed.minutes, { shiftEnd: endpoint === 'start' });
        timeInput.value = `${String(parsed.hours).padStart(2, '0')}:${String(parsed.minutes).padStart(2, '0')}`;
        if (timeGroup) timeGroup.classList.remove('is-invalid');
        return;
    }
    const existing = endpoint === 'start' ? startDate : endDate;
    timeInput.value = existing ? formatTimeHHMM(existing) : '';
    if (timeGroup) timeGroup.classList.remove('is-invalid');
}

function handleCalendarPopoverClick(target) {
    const navBtn = target.closest('[data-cal-nav]');
    if (navBtn) {
        const delta = Number(navBtn.dataset.calNav);
        const nextMonth = new Date(calendarViewYear, calendarViewMonth + delta, 1);
        calendarViewYear = nextMonth.getFullYear();
        calendarViewMonth = nextMonth.getMonth();
        renderCalendarPopover();
        return;
    }

    const todayBtn = target.closest('[data-cal-action="today"]');
    if (todayBtn) {
        const now = new Date();
        calendarViewYear = now.getFullYear();
        calendarViewMonth = now.getMonth();
        renderCalendarPopover();
        return;
    }

    const dayBtn = target.closest('.dt-day-btn[data-iso-date]');
    if (dayBtn && openPopover) {
        const parts = dayBtn.dataset.isoDate.split('-').map(Number);
        if (parts.length !== 3) return;
        const endpoint = openPopover.endpoint;
        const existing = (endpoint === 'start' ? startDate : endDate) ||
            (endpoint === 'end' && startDate ? startDate : null);
        const hours = existing ? existing.getHours() : 9;
        const minutes = existing ? existing.getMinutes() : 0;
        const nextDate = new Date(parts[0], parts[1] - 1, parts[2], hours, minutes, 0, 0);
        const { dateBtn } = getEndpointElements(endpoint);
        closeOpenDateTimePopover();
        commitEndpointDate(endpoint, nextDate, { shiftEnd: endpoint === 'start' });
        if (dateBtn) dateBtn.focus();
    }
}

function handleTimePopoverClick(target) {
    const optionBtn = target.closest('.dt-time-option[data-hours][data-minutes]');
    if (!optionBtn || !openPopover) return;
    const hours = Number(optionBtn.dataset.hours);
    const minutes = Number(optionBtn.dataset.minutes);
    const endpoint = openPopover.endpoint;
    const { timeInput } = getEndpointElements(endpoint);
    closeOpenDateTimePopover();
    commitTimeSelection(endpoint, hours, minutes, { shiftEnd: endpoint === 'start' });
    if (timeInput) {
        timeInput.value = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        timeInput.focus();
    }
}

/**
 * Close any open calendar or time popover and clear `aria-expanded` attributes.
 * @returns {boolean} True if a popover was open and closed.
 */
export function closeOpenDateTimePopover() {
    const calPopover = document.getElementById('dt-calendar-popover');
    const timePopover = document.getElementById('dt-time-popover');
    const wasOpen = Boolean(
        openPopover ||
        calPopover?.classList.contains('is-open') ||
        timePopover?.classList.contains('is-open'),
    );

    [calPopover, timePopover].forEach(pop => {
        if (!pop) return;
        pop.classList.remove('is-open');
        pop.setAttribute('aria-hidden', 'true');
    });

    ['start', 'end'].forEach(ep => {
        const { dateBtn, timeInput } = getEndpointElements(ep);
        if (dateBtn) dateBtn.setAttribute('aria-expanded', 'false');
        if (timeInput) timeInput.setAttribute('aria-expanded', 'false');
    });

    openPopover = null;
    return wasOpen;
}

/**
 * Sync the visual schedule controls and weekday/sanity summary from `#edit-event-start` and `#edit-event-end`.
 */
export function syncDateTimeEditorFromInputs() {
    const startRaw = document.getElementById('edit-event-start')?.value || '';
    const endRaw = document.getElementById('edit-event-end')?.value || '';

    const parsedStart = parseIsoDateTime(startRaw);
    const parsedEnd = parseIsoDateTime(endRaw);

    startDate = parsedStart ? parsedStart.date : null;
    startHasTz = parsedStart ? parsedStart.hasTimezone : false;
    endDate = parsedEnd ? parsedEnd.date : null;
    endHasTz = parsedEnd ? parsedEnd.hasTimezone : false;

    if (startDate && endDate && endDate.getTime() > startDate.getTime()) {
        lastValidDurationMs = endDate.getTime() - startDate.getTime();
    } else if (!startDate || !endDate) {
        lastValidDurationMs = DEFAULT_DURATION_MS;
    }

    renderScheduleUI();

    if (openPopover?.kind === 'calendar') {
        renderCalendarPopover();
    } else if (openPopover?.kind === 'time') {
        renderTimePopover();
    }
}

/**
 * Reset open popovers, raw ISO panel visibility, and validation highlights when closing or clearing the editor.
 */
export function resetDateTimeEditor() {
    closeOpenDateTimePopover();
    const rawPanel = document.getElementById('dt-raw-iso-panel');
    const isoBtn = document.getElementById('dt-iso-toggle-btn');
    if (rawPanel) rawPanel.classList.add('hidden');
    if (isoBtn) isoBtn.setAttribute('aria-expanded', 'false');
    document.querySelectorAll('.dt-endpoint, .dt-time-group, #dt-schedule-summary').forEach(el => {
        el.classList.remove('is-invalid', 'is-warn');
    });
}

/**
 * Validate that edited start and end timestamps do not form an inverted schedule range.
 * @returns {{ok: boolean, message: string}}
 */
export function validateEditorSchedule() {
    const startRaw = document.getElementById('edit-event-start')?.value || '';
    const endRaw = document.getElementById('edit-event-end')?.value || '';
    const parsedStart = parseIsoDateTime(startRaw);
    const parsedEnd = parseIsoDateTime(endRaw);

    if (parsedStart && parsedEnd && parsedEnd.date.getTime() <= parsedStart.date.getTime()) {
        return {
            ok: false,
            message: 'End date & time must be after start date & time.',
        };
    }
    return { ok: true, message: '' };
}

/**
 * Bind DOM event listeners for the Event Preview & Edit date/time schedule picker.
 * Safe to invoke multiple times; binds once.
 * @param {{onChange?: () => void}} [options]
 */
export function initDateTimeEditor(options = {}) {
    const callback = options && options.onChange;
    if (typeof callback === 'function') {
        changeHandler = callback;
    }
    if (initialized) return;
    initialized = true;

    document.getElementById('edit-start-prev-day')?.addEventListener('click', () => stepEndpointByDays('start', -1));
    document.getElementById('edit-start-next-day')?.addEventListener('click', () => stepEndpointByDays('start', 1));
    document.getElementById('edit-end-prev-day')?.addEventListener('click', () => stepEndpointByDays('end', -1));
    document.getElementById('edit-end-next-day')?.addEventListener('click', () => stepEndpointByDays('end', 1));

    document.getElementById('edit-start-date-btn')?.addEventListener('click', () => openDateTimePopover('calendar', 'start'));
    document.getElementById('edit-end-date-btn')?.addEventListener('click', () => openDateTimePopover('calendar', 'end'));

    ['start', 'end'].forEach(endpoint => {
        const { timeInput } = getEndpointElements(endpoint);
        if (!timeInput) return;

        timeInput.addEventListener('focus', () => openDateTimePopover('time', endpoint));
        timeInput.addEventListener('click', () => openDateTimePopover('time', endpoint));
        timeInput.addEventListener('input', e => handleTimeFieldInput(endpoint, e.target.value));
        timeInput.addEventListener('blur', () => {
            handleTimeFieldBlur(endpoint);
        });
        timeInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                handleTimeFieldBlur(endpoint);
                closeOpenDateTimePopover();
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!openPopover || openPopover.kind !== 'time' || openPopover.endpoint !== endpoint) {
                    openDateTimePopover('time', endpoint);
                }
                const popover = document.getElementById('dt-time-popover');
                const focusTarget = popover?.querySelector('.dt-time-option.is-selected') ||
                    popover?.querySelector('.dt-time-option');
                if (focusTarget) focusTarget.focus();
            }
        });
    });

    document.querySelectorAll('.dt-duration-chip[data-duration-minutes]').forEach(chip => {
        chip.addEventListener('click', () => {
            const mins = Number(chip.dataset.durationMinutes);
            if (!Number.isFinite(mins) || mins <= 0) return;
            const baseStart = startDate || new Date();
            if (!startDate) {
                startDate = baseStart;
            }
            const nextEnd = applyDurationMinutes(baseStart, mins);
            lastValidDurationMs = mins * 60000;
            endDate = nextEnd;
            writeIsoInputsFromState();
            renderScheduleUI();
            changeHandler();
        });
    });

    const isoToggleBtn = document.getElementById('dt-iso-toggle-btn');
    const rawIsoPanel = document.getElementById('dt-raw-iso-panel');
    if (isoToggleBtn && rawIsoPanel) {
        isoToggleBtn.addEventListener('click', () => {
            const willOpen = rawIsoPanel.classList.contains('hidden');
            rawIsoPanel.classList.toggle('hidden', !willOpen);
            isoToggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });
    }

    ['edit-event-start', 'edit-event-end'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('input', () => {
            syncDateTimeEditorFromInputs();
            changeHandler();
        });
    });

    document.getElementById('dt-calendar-popover')?.addEventListener('click', e => {
        handleCalendarPopoverClick(e.target);
    });

    const timePopover = document.getElementById('dt-time-popover');
    if (timePopover) {
        timePopover.addEventListener('mousedown', e => {
            if (e.target.closest('.dt-time-option')) {
                e.preventDefault();
            }
        });
        timePopover.addEventListener('click', e => {
            handleTimePopoverClick(e.target);
        });
        timePopover.addEventListener('keydown', e => {
            const current = e.target.closest('.dt-time-option');
            if (!current) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                current.nextElementSibling?.focus();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                current.previousElementSibling?.focus();
            }
        });
    }

    document.addEventListener('click', e => {
        if (!openPopover) return;
        if (
            e.target.closest('.dt-popover') ||
            e.target.closest('.dt-date-trigger') ||
            e.target.closest('.dt-time-input')
        ) {
            return;
        }
        closeOpenDateTimePopover();
    });
}
