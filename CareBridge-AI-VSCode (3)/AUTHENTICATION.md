# CareBridge accounts

Use Node 24 or newer with built-in SQLite. Run `npm run dev` from the project root and open http://localhost:3000. The server listens on loopback. Use one hostname consistently. If APP_URL is configured it must match the browser origin exactly, including port.

The service creates a private database at `~/.carebridge-ai/carebridge.sqlite`. To change the location, set CAREBRIDGE_DATA_DIR to a directory outside the web project. Run the server and doctor commands with the same data directory. Restrict OS access to the service operator. The database contains health information and requires protected storage and backups. The old shared JSON file is preserved and is never imported into a new account.

## Patient

Create a patient account and log in. Each new patient starts with an empty chart. Passwords must have 15 to 256 characters. Patient registration does not verify ownership of an email address. Email recovery is not configured.

## Doctor

Doctors register directly with their name, email, phone, medical council, registration number, specialization and password. Only a trusted administrator with local database access can make decisions. Run these commands from a private terminal.

1. Run `npm run doctor -- pending` to see pending applications and their account IDs. Use `npm run doctor -- list` for all statuses.
2. Independently confirm the applicant's identity, ownership of the email address, specialization and current registration with the licensing authority. The app does not contact a registry.
3. Run `npm run doctor -- approve ACCOUNT_ID` after verification. The existing verify command remains an alias.
4. To request corrections run `npm run doctor -- reject ACCOUNT_ID "Reason for correction"`. Rejected applicants sign in with their existing credentials to correct and resubmit. Legacy pending applications missing specialization require correction. Use `npm run doctor -- revoke ACCOUNT_ID` to disable access permanently.
5. To assign a doctor, the patient opens **Caregiver Invitation & Approval**, enters the verified doctor's email and selects **Grant doctor access**. The doctor can read the assigned chart and review prescriptions. The patient can revoke the connection. Reload the doctor's dashboard to see assignment changes immediately.

## Caregiver

1. Open **Family Care Circle** or **Caregiver Invitation & Approval** in the patient dashboard. Enter the caregiver's email and generate a one-time code. Share it privately. It expires after 24 hours. A new code replaces any unused code for that patient and email.
2. New caregivers register with the invited email and code. Registration creates a pending request. Existing caregivers sign in and enter the code under **Connected Patients**. Both can check their request status without seeing any unapproved patient identity or chart.
3. The patient checks the name and email, then chooses **Approve** or **Reject**. Approval shares the patient's name. All medical permissions start disabled. Use the permissions table for the medication schedule, appointments, missed-dose alerts and schedule history. Alerts and history also require schedule access. Caregivers have read-only access.
4. **Revoke access** removes this patient's grant immediately. Other approved connections remain available. Reconnecting after rejection or revocation requires a new invitation and approval. A caregiver disabled by the previous account-wide revocation system stays disabled.
5. Open dashboards receive refresh notifications through server-sent events. Configure reverse proxies to pass through the event stream at `/api/connections/events` without buffering. The API checks current grants independently of these notifications.

## Sessions and operations

- Session cookies are HTTP-only, same-site and expire after 30 minutes of inactivity or eight hours in total. Log out on shared devices.
- For deployment, build with `npm run build`, set NODE_ENV to production and APP_URL to the public HTTPS origin, then run `npm start` behind a trusted TLS reverse proxy on the same host. Forward the original Host. Never expose the development server publicly.
- Keep GEMINI_API_KEY only on the server. Authentication does not require it.
- Run `npm run test:auth` for integration tests. The suite uses a temporary SQLite database and ephemeral loopback port. Login throttling is per server process.
- This implementation does not provide MFA, encrypted database storage or a medical registry integration. Arrange an independent security and privacy review before real clinical use.
