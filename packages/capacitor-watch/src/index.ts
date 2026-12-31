import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type {
  DistanceUnit,
  TreadmillRun,
  TreadmillStep,
  WatchStep,
  WatchWorkout,
} from '@plansays/engine';

export type WatchAuthorization = 'notDetermined' | 'denied' | 'restricted' | 'authorized';
export interface WatchStatus {
  supported: boolean;
  // Absent when the phone did not say in time
  paired?: boolean;
  watchApp?: boolean; // our own app is installed on that watch
  authorization: WatchAuthorization;
}
export interface ScheduledWorkout {
  sessionId: string;
  planId: string;
}
// A workout with its names as text, as the watch shows them
export type NativeStep = Omit<WatchStep, 'label'> & { readonly name: string };
export type NativeWorkout = Omit<WatchWorkout, 'nameId' | 'warmup' | 'blocks' | 'cooldown'> & {
  readonly name: string;
  readonly warmup?: NativeStep;
  readonly blocks: readonly { readonly repeat: number; readonly steps: readonly NativeStep[] }[];
  readonly cooldown?: NativeStep;
};
export type NativeTreadmillRun = TreadmillRun & { readonly name: string };
// A run for our own watch app. choice: where the runner starts, until they choose on the watch
export interface NativeWatchRun {
  readonly sessionId: string;
  readonly run: NativeTreadmillRun;
  readonly outdoor: NativeWorkout;
  readonly choice: 'treadmill' | 'outdoor';
}
export interface WatchSchedulerPlugin {
  status(): Promise<WatchStatus>;
  requestAuthorization(): Promise<WatchStatus>;
  // missing: the ones the phone still did not list as scheduled after a second try
  // offered: the watch runs handed over to our watch app: all, or none when that failed. A run in both
  // lists has one plan id
  // watchRuns: absent leaves our watch app as it is, for when it isn't known whether there is one
  // Rejects with code 'notAuthorized' without Apple's permission, but not when there are watch runs, nor when
  // both lists are empty and the runner was never asked. Empty watchRuns empty our watch app also then
  replaceAll(options: {
    workouts: readonly NativeWorkout[];
    watchRuns?: readonly NativeWatchRun[];
    language?: string;
  }): Promise<{
    scheduled: ScheduledWorkout[];
    missing: ScheduledWorkout[];
    offered: ScheduledWorkout[];
  }>;
  // A watch was paired or unpaired, or our app was installed on it or removed
  addListener(event: 'watchChanged', listener: () => void): Promise<PluginListenerHandle>;
}

export const WatchScheduler = registerPlugin<WatchSchedulerPlugin>('WatchScheduler');

// t: moving seconds; d: metres so far; hr: average bpm over the 5 s before t
export interface NativeTrackPoint {
  t: number;
  d: number;
  hr?: number;
}
// The app that saved the workout in Health; name is the source's name, which for Apple sources
// is the device's name
export interface NativeRunSource {
  bundleId: string;
  name: string;
}
export interface NativeFoundRun {
  workoutId: string;
  // Absent for a run started in the Workout app
  planId?: string;
  start: string;
  end: string;
  indoor: boolean;
  distanceM: number;
  movingS: number;
  elapsedS: number;
  steps: { durationS: number; distanceM: number }[];
  effort?: number;
  track: NativeTrackPoint[];
  source: NativeRunSource;
  // metres, when Health has them
  ascentM?: number;
  descentM?: number;
  // The two only on Android. YYYY-MM-DD: the day it ended where it was run
  date?: string;
  // Of the whole run, when its track has no heart rate
  avgHr?: number;
  // Only for a treadmill run recorded by our watch app: its session and the steps really run
  treadmill?: {
    plannedId: string;
    unit: 'km' | 'mi';
    steps: { durationS: number; distanceM: number }[];
    isComplete: boolean;
  };
}
// A Health workout that is not a run; type is one of the engine's activity types
export interface NativeActivity {
  workoutId: string;
  start: string;
  end: string;
  type: string;
  durationS: number;
  distanceM?: number;
  avgHr?: number;
  maxHr?: number;
  ascentM?: number;
  source: NativeRunSource;
}
// steps: only on Android
export type NativeHistoryRun = Omit<NativeFoundRun, 'planId' | 'steps'> &
  Partial<Pick<NativeFoundRun, 'steps'>>;
export interface RunImportStatus {
  available: boolean;
  asked: boolean;
  historyAsked: boolean;
}
export interface Notice {
  id: string;
  title: string;
  body: string;
  route: string;
}
export interface RunImportPlugin {
  status(): Promise<RunImportStatus>;
  requestAuthorization(): Promise<RunImportStatus>;
  // Reads workouts, distance and heart rate; asks for no notifications
  requestHistoryAuthorization(): Promise<RunImportStatus>;
  setEnabled(options: { enabled: boolean }): Promise<void>;
  // Forgets everything about imported runs and treats Health as never asked, until one of the
  // request methods is called again; also removes Plan Says Run's notifications
  reset(): Promise<void>;
  // Rejects with code 'locked' while the phone is locked and HealthKit cannot be read; failed
  // counts the workouts skipped this pass because their plan could not be read; unreadable lists
  // workouts whose plan is still unreadable a day after they ended, for the app to record without
  // a plan; late, only on Android, lists whole runs handled in the last day that now have distance,
  // heart rate, climb or laps they came without, again until markHandled
  foundRuns(): Promise<{
    runs: NativeFoundRun[];
    failed: number;
    unreadable: NativeHistoryRun[];
    late?: NativeFoundRun[];
  }>;
  // Workouts that are not runs, from the import window; acknowledged with markHandled
  foundActivities(): Promise<{ activities: NativeActivity[] }>;
  // Running workouts that ended before the import window; before is the window's start (ISO, whole
  // seconds), and a run ending in its second counts. On Android without those already acknowledged,
  // and rejects with code 'failed' when Health Connect isn't connected
  historyCount(): Promise<{ total: number; before: string }>;
  // Newest end first, ending before or in the second of `before`, leaving out the ids in
  // excluding; rejects with code 'locked' like foundRuns
  historyRuns(options: {
    before: string;
    excluding: string[];
    limit: number;
  }): Promise<{ runs: NativeHistoryRun[] }>;
  markHandled(options: { workoutIds: string[] }): Promise<void>;
  // Running workouts deleted from Health since the last confirmed anchor; pass the anchor to
  // confirmDeleted once those runs are removed, or they are reported again
  deletedRuns(): Promise<{ workoutIds: string[]; anchor: string }>;
  // Rejects when the anchor did not come from deletedRuns
  confirmDeleted(options: { anchor: string }): Promise<void>;
  efforts(options: {
    workoutIds: string[];
  }): Promise<{ efforts: { workoutId: string; effort?: number }[] }>;
  // YYYY-MM-DD; absent when Health has no birth date or its read was denied
  birthDate(): Promise<{ birthDate?: string }>;
  notify(options: Notice): Promise<void>;
  finished(): Promise<void>;
  // On Android: there were too many runs for one pass
  addListener(event: 'runsChanged', listener: () => void): Promise<PluginListenerHandle>;
  addListener(
    event: 'notificationTap',
    listener: (data: { route: string }) => void,
  ): Promise<PluginListenerHandle>;
}

export const RunImport = registerPlugin<RunImportPlugin>('RunImport');

export type HealthPermission =
  'runs' | 'distance' | 'heartRate' | 'speed' | 'elevation' | 'background' | 'history';
export interface HealthConnectStatus {
  // Up to Android 13 it is an app, to install or update; unavailable: not on this phone
  phone: 'ready' | 'install' | 'update' | 'unavailable';
  // The runner connected it and runs may be read
  connected: boolean;
  granted: HealthPermission[];
  // YYYY-MM-DD: the day it was connected, the first whose runs come in; absent when it isn't
  since?: string;
  // Runs held back for up to an hour, until their distance is there
  waiting: number;
  // The runner asked for the runs from before that day
  past: boolean;
  // This Health Connect has a permission for the runs from more than 30 days before it
  offersHistory: boolean;
  // Whether new runs may be looked for while the app is closed; unavailable: this Health Connect has no
  // permission for it
  background: 'on' | 'ask' | 'unavailable';
}
// Android only; what it finds comes through RunImport. Each call but openStore and openSettings also
// rejects with code 'failed' when Health Connect gives no answer
export interface HealthConnectPlugin {
  status(): Promise<HealthConnectStatus>;
  // Asks for what is missing of runs, distance, heart rate, speed and elevation. Rejects with
  // 'failed' when Android can't ask, or is still taking the permissions away after a disconnect
  connect(): Promise<HealthConnectStatus>;
  // Turns on the runs from before the first day, which come through historyRuns and are acknowledged
  // with markHandled. Asks for the history where Android has that permission; without it only the last
  // 30 days come. Rejects with 'failed' when it isn't connected or Android can't ask
  addPastRuns(): Promise<HealthConnectStatus>;
  // Asks for reading while the app is closed, where Android has that permission. RunChecks then looks for
  // new runs. Rejects with 'failed' when it isn't connected or Android can't ask
  allowBackground(): Promise<HealthConnectStatus>;
  // Gives the permissions back, from Android 14 on once the runner leaves the app; granted has them
  // until then. It is off also when that fails and this rejects
  disconnect(): Promise<HealthConnectStatus>;
  // Where to install or update Health Connect. Rejects with 'failed' when nothing can open it
  openStore(): Promise<void>;
  // Rejects with 'failed' when nothing can open them
  openSettings(): Promise<void>;
  // These may come in again
  forget(options: { workoutIds: string[] }): Promise<void>;
}

export const HealthConnect = registerPlugin<HealthConnectPlugin>('HealthConnect');

export type Theme = 'system' | 'light' | 'dark';
// The colour of the clock and the icons beside it; default follows the theme
export type StatusBarStyle = 'default' | 'light' | 'dark';
// What the phone says without the app. chosen: the language chosen in Settings, absent when the phone
// decides; body holds {time} and {day}, written in timeFormat and dayFormat, DateFormatter
// patterns
export interface NativeLanguage {
  language: string;
  chosen?: string;
  missedRuns: { title: string; body: string; dayFormat: string; timeFormat: string };
}
export interface AppSettingsPlugin {
  setTheme(options: { theme: Theme }): Promise<void>;
  // Kept until the next call. The page gets chosen as window.plansaysPhone at the next launch, on
  // Android also when it reloads
  setLanguage(options: NativeLanguage): Promise<void>;
  setStatusBar(options: { style: StatusBarStyle }): Promise<void>;
  // A light haptic tap. Android gives none when the vibration of touches is off
  tap(): Promise<void>;
  // The phone's region setting, such as US; absent when it has none
  region(): Promise<{ region?: string }>;
  // Opens the share sheet, on Android the dialog that saves a file, for a file in the app's caches
  // (path: a file:// URI). Resolves once that has closed, on Android with the file written;
  // completed is whether the runner shared or saved it. Rejects with 'invalidFile' for any other
  // path and 'failed' when it cannot open or reports an error, or the file could not be written
  shareFile(options: { path: string }): Promise<{ completed: boolean }>;
}

export const AppSettings = registerPlugin<AppSettingsPlugin>('AppSettings');

export type CalendarAuthorization = 'notDetermined' | 'denied' | 'restricted' | 'authorized';
// date: YYYY-MM-DD; time: HH:MM on the phone's clock; start and end: ISO instants
export type NativeCalendarTime =
  | { readonly kind: 'day'; readonly date: string }
  | {
      readonly kind: 'local';
      readonly date: string;
      readonly time: string;
      readonly durationS: number;
    }
  | { readonly kind: 'exact'; readonly start: string; readonly end: string };
export interface NativeCalendarEvent {
  readonly id: string;
  readonly title: string;
  readonly notes?: string;
  readonly when: NativeCalendarTime;
}
export interface CalendarSyncPlugin {
  // Write-only access counts as denied. Android says only denied or authorized
  status(): Promise<{ authorization: CalendarAuthorization }>;
  // Rejects with code 'failed' when the phone could not ask
  requestAuthorization(): Promise<{ authorization: CalendarAuthorization }>;
  // Makes the calendar when there is none yet. Rejects with code 'notAuthorized', 'restricted',
  // 'calendarGone', 'noAccount', 'invalidEvent' or 'failed'; 'restricted' and 'noAccount' only on iOS
  replaceAll(options: { events: readonly NativeCalendarEvent[] }): Promise<void>;
  // Removes the app's events, and its calendar when nothing else is in it. Resolves, also without
  // access, when the plugin has no calendar on record. Rejects with code 'notAuthorized', 'restricted'
  // or 'failed'
  remove(): Promise<void>;
}

export const CalendarSync = registerPlugin<CalendarSyncPlugin>('CalendarSync');

export interface RunCheckWords {
  channel: string;
  title: string;
  body: string;
}
export interface RunCheckStatus {
  // ask: the runner hasn't chosen to have the checks yet; off: refused or turned off in Android's
  // settings
  notifications: 'on' | 'ask' | 'off';
  // The app has explained it once
  offered: boolean;
  // A notification told about a run of intervals.icu today that the app hasn't handled yet
  found: boolean;
  // Android itself asks next: from version 13 on, unless notifications are allowed already
  phoneAsks: boolean;
}
// Android only
export interface RunChecksPlugin {
  status(): Promise<RunCheckStatus>;
  setOffered(): Promise<void>;
  requestNotifications(): Promise<RunCheckStatus>;
  openNotificationSettings(): Promise<void>;
  // Takes the place of the days before. No days: no checks, and the notification goes too. since: the
  // first day for intervals.icu, which isn't looked at without it; Health Connect is looked at when it is
  // connected and may be read in the background. held: the runs of the last two days in the app (ISO
  // instants), whose copies are not told about
  setDays(options: {
    since?: string;
    days: readonly { date: string; distanceM?: number; movingS?: number }[];
    held: readonly { start: string; end: string }[];
    words: RunCheckWords;
  }): Promise<void>;
  // Epoch milliseconds; 0: no pause
  pausedUntil(): Promise<{ until: number }>;
  pause(options: { until: number }): Promise<void>;
  // Stops at once and forgets everything, also what was offered
  reset(): Promise<void>;
  addListener(
    event: 'noticeTap',
    listener: (data: { date: string }) => void,
  ): Promise<PluginListenerHandle>;
}

export const RunChecks = registerPlugin<RunChecksPlugin>('RunChecks');

// A treadmill run on the watch as it stands, sent every second: LiveMessage and RunState of the Swift
// package treadmill-run. Times are milliseconds since 1970
export interface LiveState {
  // planDone: the last step is over and nothing counts until the runner answers; extra: running on after it
  phase: 'running' | 'paused' | 'planDone' | 'extra';
  // The last one from planDone on
  stepIndex: number;
  kph: number;
  // Absent while walking and after the plan
  plannedKph?: number;
  metres: number;
  movingS: number;
  stepMetres: number;
  stepS: number;
  // One of them for a step with an end
  leftMetres?: number;
  leftS?: number;
  // Absent in the last step
  next?: { stepIndex: number; kph: number };
  // 10 to 1 before a step ends by itself
  warnS?: number;
  planDoneAt?: number;
}
export interface LiveMessage {
  version: 1;
  runId: string;
  // Rises with every message of a run
  number: number;
  sentAt: number;
  name: string;
  unit: DistanceUnit;
  steps: readonly TreadmillStep[];
  state: LiveState;
  heartRate?: number;
  // The last 10 presses the watch dealt with, also those it refused
  answered: readonly string[];
  ended?: 'saved' | 'discarded';
}
// The end of a run alone, as the watch leaves it for a phone that is out of reach
export type LiveRunEnd = Required<Pick<LiveMessage, 'version' | 'runId' | 'ended'>>;
export type LivePress = 'faster' | 'slower' | 'backToPlanned' | 'pause' | 'resume' | 'nextStep';
// iOS only: the run our watch app records
export interface LiveRunPlugin {
  // The newest message, and how long ago the phone received it. Without one there is no run
  current(): Promise<{ message?: LiveMessage; ageMs?: number }>;
  // number and stepIndex: of the message the runner saw. The id is in `answered` once the watch dealt with
  // it, spelled the same. Rejects with code 'lost' without a connection
  send(options: { kind: LivePress; stepIndex: number; number: number }): Promise<{ id: string }>;
  // The screen stays on, and may turn sideways, only while the page is shown
  setPage(options: { shown: boolean }): Promise<void>;
  // Of the notification that a run started
  setWords(options: { title: string; body: string }): Promise<void>;
  addListener(
    event: 'liveRun',
    listener: (message: LiveMessage | LiveRunEnd) => void,
  ): Promise<PluginListenerHandle>;
}

export const LiveRun = registerPlugin<LiveRunPlugin>('LiveRun');

export interface OpenLinkPlugin {
  // Opens a link of openGym or an https link outside the app. opened: false when nothing on the phone
  // can open it, so for openGym when it isn't installed. Rejects with code 'invalidLink' for any other link
  open(options: { url: string }): Promise<{ opened: boolean }>;
}

// Not on Android yet. A browser can't tell whether another app opened, so there it opens nothing
export const OpenLink = registerPlugin<OpenLinkPlugin>('OpenLink', {
  web: { open: () => Promise.resolve({ opened: false }) } satisfies OpenLinkPlugin,
});
