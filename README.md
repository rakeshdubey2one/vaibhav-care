# Vaibhav Care — family diabetes & nutrition diary

A mobile-friendly family PWA for recording food, glucose readings, insulin actually administered, activity and sleep. The goal is a reliable shared diary and consultation summary—not a dosing calculator or emergency monitoring service.

## What's included in this update

- Shared family food library: foods entered in meals are saved to Firestore and become suggestions for all approved family accounts.
- Multiple foods per meal, with portion and optional carbohydrate fields.
- Microphone dictation beside open text fields, including food, portion, site and notes. Language options: English (India), Hindi and Telugu. Speech recognition depends on browser/device support; typing remains available. Review recognised text before saving.
- Sleep start and end times with automatically calculated duration; activity duration and intensity remain separate.
- Edit actions on today's timeline and a History view for editing previously saved meal, glucose, insulin, activity and sleep entries.
- Doctor-summary CSV export containing recorded dates/times, glucose values/source/context, meals/portions/carbs, insulin entries, activity and sleep start/end/duration.
- Consistent colour-coded meal chips (breakfast, snacks, lunch, dinner, bedtime snack) and separate Fiasp/Tresiba chips in timeline, meal diary and history.\n- Date-filtered History with an All dates option; the meal count follows the selected timeline date.\n- Optional on-device reminder prompts at 7:00 AM, 1:00 PM, 7:00 PM and 10:00 PM, with notification permission and vibration where supported. These prompts run only while the app/PWA is open; reliable delivery while fully closed requires a server-scheduled push notification service.\n- Versioned service-worker cache. App HTML/JS/CSS use network-first loading so new deployments are picked up more reliably; cached shell is used as an offline fallback.

## Update v7: colours, overview, date navigation everywhere, insulin alarm, installable app

- **Colour + icon per category**: Breakfast 🍳 amber, Mid-morning snack 🍪 peach, Lunch 🍛 blue, Evening snack 🥨 pink, Dinner 🍽️ indigo, Bedtime snack 🥛 lilac. Insulin uses bold solid chips: Fiasp ⚡ orange ("rapid"), Tresiba ⏳ green ("basal"). The entry form uses tappable chips instead of dropdowns, and the meal type defaults from the time of day.
- **Overview cards**: gradient cards with icons. The glucose card turns green, amber or red (in range / above 180 / below 70). The meals card shows an icon for each meal logged. The lows card turns red when there is a reading below 70. Every card opens the day list.
- **Date navigation everywhere**: Overview, Daily timeline, the day list (Meals / Glucose / Insulin / Lows tabs), History and the weekly chart (‹ › moves a week) share one selected date. Future dates are blocked.
- **Weekly chart**: covers the 7 days ending on the selected date, with a shaded 70–180 band, colour-coded points and a summary (readings, average, % 70–180, below 70, above 180).
- **Insulin alarm** at 7:00 AM, 1:00 PM, 7:00 PM and 10:00 PM: a notification, vibration, and a beeping full-screen alarm with Log dose / Snooze 10 min / Dismiss. It also rings if the app is opened up to 30 minutes late. It skips a time when a dose is already logged near it. Today's slots show Logged / Due now / Not logged, and a banner appears when a dose is due. Google Calendar daily-repeat links are a back-up for when the app is closed.
- **Installable app**: icons were added to the manifest, so Chrome on Android shows **Install app**. Long-press the home-screen icon for shortcuts: Log insulin, Log meal, Log glucose.

## Deploy from the application folder

1. Back up your current folder and keep the existing Firebase project `vaibhav-care`.
2. Replace the application files with these files. Do not create a new Firebase project.
3. Confirm the three approved Google email addresses in both `app.js` (`allowedEmails`) and `firestore.rules` are correct. Do not add anyone who should not access family health records.
4. In PowerShell, from this folder, run:

   ```powershell
   firebase use vaibhav-care
   firebase deploy --only hosting,firestore:rules
   ```

5. Once deployment completes, open `https://vaibhav-care.web.app`. On each family device, refresh the app. If an old version remains, close the app/tab, clear the site's cached data once, and reopen it.

## Firestore data and security

Existing entries remain under `families/vaibhav-care/entries`. The shared food list is stored separately under `families/vaibhav-care/foodLibrary`. The updated rules allow only the three verified family accounts to read/write these paths. Review the emails before publishing the rules. Never make the database public.

The application does not delete existing entries. Family members can edit saved entries. Firestore rules permit authorised family members to update or delete records at the database level, and the UI provides a Delete action with a confirmation prompt.

## Glucose / Libre 2 note

Glucose values can be entered by hand from the Libre 2 display/app or a finger-prick meter. The app does **not** connect to LibreView or log in to Abbott; sensor history comes in only through a user-initiated CSV import.

**Libre CSV import:** under the weekly chart, *Import Libre CSV* reads a LibreView export (LibreView → Glucose History → Download glucose data). Parsing lives in `libre-import.js` (columns are found by header name; mg/dL or mmol/L; day-first or month-first dates; timestamps are the phone's local time).
- Only sensor (Record Type 0, every 15 min) and scan (Type 1) glucose rows are imported. LibreLink insulin/food/notes rows are skipped, so the app's insulin log stays the record of doses actually given.
- Only readings within 14 days of the newest reading in the file are kept (`LIBRE_RECENT_DAYS` in `app.js`); older feed is skipped and counted.
- A confirmation shows counts and the date range before anything is written. Re-importing merges and never duplicates.
- Readings are stored as one `libreDay` document per day (`entries/libre-YYYY-MM-DD`, an array of `{t, v, k}`) so ~96 readings a day don't crowd out diary entries in the 1,000-entry listener. No Firestore rule change is needed.
- Sensor data feeds the glucose card, lows (counted as episodes: readings below 70 more than 30 min apart start a new one), weekly stats and chart (thin red line), the timeline (one summary row per day) and the doctor CSV (labelled "imported"). Each day's imported data can be removed from the Glucose list.

## Clinical and privacy boundaries

- Record the insulin dose actually administered; do not use the app to calculate, recommend or change insulin doses.
- The treating diabetologist should interpret trends and make treatment decisions.
- This is not an emergency alert service. Follow Vaibhav's prescribed hypo/emergency plan.
- Use only trusted devices/accounts. Microphone access is requested by the browser when voice input is used; voice recognition may be processed by the browser's speech service. Do not dictate sensitive information unnecessarily.
- Keep the Firebase project under family control. Do not share service-account private keys or passwords.


## Update: date navigation, delete and mobile editing
- Daily Timeline supports previous/next day navigation and a date picker.
- Meal count and meal drill-down follow the selected date.
- Timeline, meal list and History support Edit and confirmed Delete.
- Textareas auto-grow as text is entered and dialog scrolling is tuned for mobile.
- Service worker cache version is bumped to v5 so clients request the current shell assets.

## Libre data integration note
This starter does not connect directly to Abbott/LibreLink/LibreView. Abbott's India LibreView page documents automatic upload to LibreView and sharing with a clinic using a Practice ID or email invitation. It does not publish a self-service developer API for third-party family apps. Do not automate login to LibreView or store Abbott credentials. A safe next step is a user-initiated CSV import after inspecting an export from Vaibhav's account and validating its exact column format; retain source timestamps and clearly mark imported readings.
\n\n## Reminder limitation\nThe reminder toggle is per device/browser. It requests notification permission and checks the four daily times while Vaibhav Care is open. Android may suspend a background tab or app, so this is not a guaranteed alarm and will not reliably fire after the app is force-closed. For dependable closed-app reminders, configure Firebase Cloud Messaging plus a trusted scheduled backend (for example Cloud Functions/Cloud Scheduler) and test delivery on each Android device. The reminders are prompts to check the prescribed plan, not insulin dose instructions.\n
## Update: health records — lab reports, results and insights

- **Reports** (bottom bar, or *Health insights* on Home) has three tabs:
  - **Insights**: worked out automatically from saved lab results, imported Libre sensor data and the diary. Covers glucose control now vs. earlier (GMI, time in range, variability), an hour-by-hour glucose chart, overnight/evening patterns, when lows tend to happen (and whether exercise was logged before them), flagged lab values, normal panels, checks that are due or missing (HbA1c every 3 months; lipids, kidney, thyroid, urine albumin/creatinine and eye check yearly), and orders with no results yet. Ends with *Questions for the next doctor visit* (copyable). It describes the records only. It never suggests doses.
  - **Lab results**: every result grouped by panel (Diabetes, CGM, Vitamins, Lipids, Liver, Kidney, CBC…), with flags, normal ranges and each test's history. Results can be typed in, edited or deleted, and downloaded as CSV.
  - **Files**: report PDFs or photos, opened or downloaded on any family device.
- **Add files** accepts several files at once:
  - PDF/photo reports. Date, title and type are guessed from names like `2025-12-12 Lab A - HbA1c.pdf` and can be corrected before saving. Files already saved (same name and size) are unticked.
  - A lab results table: CSV with `date, lab, panel, test, value, unit, reference_range, flag`. Re-importing only adds new or changed rows.
  - A LibreView glucose export: readings are imported as before, and the export file is kept in Files.
- **Storage**: files are kept in the family's private Firestore, split into ~700 KB pieces under `families/vaibhav-care/reports/{id}/chunks`. No Firebase Storage, extra service or sign-up is needed. Results live in `families/vaibhav-care/labResults`. Nothing medical is placed in the hosted website files. Limit: 15 MB per file.
- **Deploy**: rules changed, so deploy both: `firebase deploy --only hosting,firestore:rules`.
