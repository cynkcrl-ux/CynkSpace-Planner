# CynkSpace Planner

A static, mobile-friendly personal planner. The board is the task workflow; the Day view shows fixed commitments alongside task time blocks. Tasks and commitments are separate so moving a task never changes a school event.

## Run locally

Serve this directory over HTTP (ES modules and the service worker do not run reliably from `file://`):

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000`. The app has no build step or framework. It uses browser storage by default; Google sign-in and Firestore sync need an internet connection.

## Use the planner

- Add tasks to **Inbox**, then choose **Plan today** for the tasks that fit.
- Move one task to **Doing** when you start; move it to **Done** when finished.
- Use **Day** to see school commitments, personal commitments, and tasks assigned a start time.
- Import the school calendar from the menu using an `.ics` file. Re-importing replaces the previous imported school schedule but preserves personal commitments. Hide noisy imported events from the Day view; hidden events can be restored there.
- Export a JSON backup before restoring a backup or changing devices.

ICS imports expand common daily, weekly, monthly, and yearly recurrence rules for roughly the previous month through the next two years (up to 2,500 occurrences). This is a focused importer, not a complete iCalendar implementation; unusual recurrence exceptions or vendor-specific calendar features may not be represented. Keep the original school calendar as your source of truth.

## Firebase setup

The existing Firebase web configuration is included in `src/sync.js`. It is public client configuration, not a secret. For sign-in and sync:

1. Enable Google as a Firebase Authentication provider.
2. Add your GitHub Pages hostname (for example, `account.github.io`) and any local test hostname to Firebase Authentication's authorized domains.
3. Publish the restrictions in [`firestore.rules`](firestore.rules) using the Firebase console or Firebase CLI.

Cloud sync keeps one planner document per user. If the local and cloud copies differ, the app asks which copy to keep instead of silently choosing. Large imported calendars can exceed Firestore's document-size limit; if that happens, import a shorter school-calendar export. A later scale-up can store events individually in a Firestore subcollection.
