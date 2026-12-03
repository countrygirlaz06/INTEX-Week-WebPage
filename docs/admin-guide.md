# SR&C Website: Staff Admin Guide

For SR&C staff who look after inquiries, field entries and the public website at **https://solomonrisecare.org**.
You don't need any technical knowledge. Button names below are written exactly as they appear on screen, in **bold**.

All times in the admin area are **Solomon Islands time**.

---

## 1. Signing in

### Sign in
1. Go to **https://solomonrisecare.org/login**.
2. Enter your **Email** and **Password**, then click **Log In**.
3. If you see **Check Your Email**, open your email. We sent you a **6-digit sign-in code**.
4. Type the code into **Sign-in code** and click **Verify and Log In**.

About the code:
- It always comes **by email, never by text message (SMS)**.
- It lasts **10 minutes** and works once. If you ask for a new one, only the newest code works.
- After 5 wrong codes you go back to the password step and start again.
- No code? See [Troubleshooting](#10-troubleshooting).

You stay signed in for about 8 hours of inactivity. Click **Log Out** when you finish on a shared computer.

### First time signing in
An admin creates your account. You'll get an invitation email. Use the link in it (or the temporary password) to choose your own password. The site will ask you to set a stronger one the first time.

### Forgot your password
1. On the sign-in page, click **Forgot your password?**
2. Enter your email and click **Send Reset Link**.
3. Open the email and follow the link. **It works for one hour.**
4. Choose a new password. You'll get an email confirming the change.

After 5 wrong passwords in a row, the account is locked for 15 minutes. Wait, or use **Forgot your password?**

### Who can do what

| Task | Admin | Editor | Viewer |
| --- | :-: | :-: | :-: |
| See the Overview, Inquiry CRM, Field Entries, Calendar, Donations, Activity Log, Users & Roles | Yes | Yes | Yes |
| Assign an owner / change an inquiry's status | Yes | No | No |
| Reply to an inquiry by email (incl. **Generate AI Draft**) | Yes | No | No |
| **Edit Details** of an inquiry | Yes | No | No |
| Add or remove inquiry notes and extra contacts | Yes | Yes | Read only |
| **Export CSV** of the CRM | Yes | No | No |
| **Approve** / **Reject** field entries | Yes | No | No |
| Withdraw consent for a field story or photo | Yes | Yes | No |
| Edit, save and **Publish** website content | Yes | Yes | Read only |
| Upload / withdraw photos in the Photo Library | Yes | Yes | No |
| Create accounts, change account types, disable accounts | Yes | No | Read only |
| Change call hours / cancel booked calls | Yes | No | No |

Other account types: **Employee** (field staff; uses the Field App only) and **Partner / Funder / Donor** (see their own portal, never the admin area).

---

## 2. Finding your way around

After signing in you land on **Overview** (`/admin`). The left-hand menu has:
**Overview · Inquiry CRM · Calendar · Field Entries · Site Content · Donations · Users & Roles · Activity Log · Notifications**

- **Notifications** turns green with a number when there are **New** inquiries *you* haven't opened yet. Opening an inquiry clears it from your bell only.
- On a phone, tap the menu (hamburger) icon to open the staff menu.
- On Overview, Field Entries and Inquiry CRM, the **Summary** button gives a short AI summary of what's there. Always check the real records before acting on it.

---

## 3. Inquiries (the CRM)

Go to **Inquiry CRM** (`/admin/inquiries`).

### Find an inquiry
1. Type a name, email or organization in **Search**.
2. Narrow it with **Type**, **Status**, **Pillar** and **Owner** (**Mine**, **Unassigned** or a person).
3. Tick **Exclude closed** to hide finished conversations.
4. Click **Apply Filters**. Click **Reset** to clear them.

The list shows the newest 100 matches. "N from this email" means the same person has written in before.

### The 5-business-day flag
An inquiry still marked **New** five weekdays after it arrived shows a **No response 5+ business days** tag.
- A banner at the top of the CRM counts them. Click **Show them** (or tick **No response in 5 business days**) to see only those.
- Moving the status to **Contacted** counts as a response and removes the flag.

### Open an inquiry
Click the person's name (or **View**). You'll see their message, areas of interest, any booked call, their other inquiries, and the **Owner & Status** box.

### Assign an owner and change the status (admins)
1. In **Owner & Status**, click **Update**.
2. Choose the **Owner**.
3. Choose the **Status**. Use them in this order:
   **New → Contacted → In conversation → Partner/Donor → Closed**
4. Click **Save Changes**.

The new owner gets an email (unless you assigned yourself). You can also pick an owner straight from the list in the CRM; that keeps the status as it was.

### Notes and extra contacts (admins and editors)
- **Notes** are for staff only. The person who wrote in never sees them. Log every call and email here. Type in **Add a note** and click **Save note**.
- **Additional contacts**: add other people at the same organization. Enter a name plus an email, phone or both, then click **Add contact**.
- You can delete your own notes. Admins can delete any note.

### Reply by email with an AI draft (admins)
Nothing is ever sent automatically. You always review and click send yourself.

1. Open the inquiry and click **Reply by Email**.
2. Click **Generate AI Draft**. A suggested subject and message appear.
3. **Read and edit** the subject and message. Fix anything that's wrong or doesn't sound like SR&C.
4. Click **Send Reply**. (Or **Cancel** to stop.)
5. Move the status to **Contacted**.

Notes:
- **Reply by Email** only shows if the person agreed to be contacted and gave a valid email.
- If you see "Email sending is unavailable until the server's email service is configured," tell the technical contact.
- Replies come from SR&C, and the person's reply goes to SR&C's contact email.

### Fix a typo in what someone submitted (admins)
Open the inquiry and click **Edit Details**. The Activity Log records what changed.

### Export the CRM to a spreadsheet (admins only)
1. In **Inquiry CRM**, set any filters you want (or leave them blank for everything).
2. Click **Export CSV**.
3. A `.csv` file downloads with every matching inquiry, including notes and contacts. Open it in Excel or Google Sheets.

Every export is recorded in the Activity Log. Treat the file as private: it holds people's contact details.

---

## 4. Field entries

Field staff send entries (visits, people served, business numbers and stories) from the Field App. Go to **Field Entries** (`/admin/field-entries`).

The page has three sections:
- **Pending review** (oldest first). These need a decision.
- **Approved** (newest first).
- **Rejected** (folded away at the bottom).

### Review an entry (admins)
1. Under **Pending review**, click **More** to see photos, consent, notes, location and details. Or click **Open Full Entry →**.
2. Check it: right project, sensible numbers, consent recorded for any people in photos or stories.
3. Click **Approve** or **Reject**.
4. Changed your mind? Open the entry and click **Move Back to Pending Review** (or **Reopen** in the list).

If the field worker edits the entry on their phone later, it goes back to **Pending review** automatically.

### What "Approved" changes on the public site
Only approved entries count. Once you approve one, it can feed:
- The home page **From the Field, Last 30 Days** numbers and the impact figures built from field reports.
- The numbers on the program (pillar) pages.
- The **Impact Map** (`/impact-map`): a project appears there once it has an approved report. The pin shows the rough area (about 1 km), never an exact home.

Pending and rejected entries never appear publicly.

### Turn an approved story into a public story
1. Open an approved entry of type **story**.
2. Under **Share on the Website**, click **Make a Public Story**.
   - Or go to **Site Content**. Approved stories are listed under **Ready to Share from the Field**. Click **Use This Story**.
3. A **draft** opens. The consent record and the first photo carry over.
4. Edit the words, then publish it (see section 5). Nothing goes live until someone publishes it.

### Withdraw consent (admins and editors)
If someone asks to be removed, open the entry and click **Withdraw Story Consent** or **Withdraw Photo Consent** for that photo. It comes off the public site straight away. This can't be undone from the admin area.

---

## 5. Site Content (editing the website)

Go to **Site Content** (`/admin/site`). It has two tabs: **Content** and **Photo Library**.

Content types: **Pages**, **Programs**, **Projects & businesses**, **Stories**, **News & updates**, **Headline figures**.

Each item shows a status: **Live**, **Unpublished changes**, **Draft**, **Hidden** or **Consent withdrawn**. A banner says when items have changes waiting to be published; click **Review them**.

### Edit and publish (admins and editors)
1. Click the item you want to change.
2. Edit the words and photos. Your work **saves automatically as a draft**. You can also click **Save Draft**.
3. Click **Preview** to see the real page with your changes (opens a new tab).
4. Optional: type a short note in **What changed?**
5. Click **Publish** (it may say **Publish Changes** or **Publish and Show on Site**).

Nothing changes on the public website until you publish. Viewers can look but can't edit or publish.

### Start something new
Click **New** and choose **News update**, **Story** or **Project or business**. Give it a title and click **Create Draft**. Then edit and publish as above.

### Other actions in the editor
- **Discard unpublished changes**: throw away your draft and go back to the live version.
- **Hide from website** / **Show on website again**: take a project, story or update off the site without deleting it.
- **Delete**: only for drafts, or for stories and updates that are already hidden.

### Version history and restoring
1. In the editor, click **History** (or **Compare and restore versions**).
2. Pick a version to see what changed (**Added** / **Removed**).
3. Click **Restore This Version**. It's copied into your draft.
4. Check it, then **Publish** to put it back on the site.

### Photos
**Upload a photo to the library**
1. Go to **Site Content → Photo Library**.
2. Under **Upload a Photo**, click **Choose a photo** (JPEG, PNG or WebP; large photos are shrunk automatically).
3. Fill in **Photo description**: what's in the photo, for people who use screen readers (e.g. "Two girls carrying water buckets home").
4. Answer **Can anyone be recognised in this photo?** If yes, fill in **Who gave consent?** and **Date consent was given**. If a child can be recognised, tick that a parent or guardian agreed.
5. Click **Add to Library**.

**Put a photo on a page**
1. In the editor, click **Browse photos** next to the photo field.
2. In **Choose a Photo**, pick from **Photo library**, **From field entries** or **Photos that came with the site**. You can also click **Upload New**.
3. Check the **Photo description** under the photo and fix it if needed.

Photos from field entries bring their own consent record with them.

### Consent and withdrawing
- **Stories** need **Who gave consent** and **Date consent was given** before they can be published. A story about a child also needs a parent's or guardian's consent.
- To withdraw a story: in the editor click **Consent withdrawn** and confirm. It comes off the site and can never be published again.
- To withdraw a photo: in **Photo Library**, click **Withdraw** on that photo. It disappears from every page that uses it, straight away.

---

## 6. Users and roles (admins)

Go to **Users & Roles** (`/admin/users`).

### Invite a new user
1. Click **Create Account**.
2. Optional: pick someone from **Start from a recent inquiry** to fill in their details.
3. Enter **First name**, **Last name**, **Email** (and phone/organization if you like).
4. Choose the **Account type** (Admin, Editor, Viewer, Employee, Partner, Funder or Donor).
5. Leave **Email an invitation to set a password** ticked.
6. Click **Create Account**.

The invitation link lasts 72 hours. If the email can't be sent, the screen shows a **temporary password**. Give it to the person yourself, privately.

### Change someone's role or email
1. Find the person (search or filter) and click **Manage** on their row.
2. Change the **Email** or **Account type**.
3. Click the save icon. Click **Cancel** to undo.

Changing someone's role signs them out everywhere. You can't change your own account type.

### Deactivate (disable) a user
Click the trash icon on the left of their row and confirm. They can no longer sign in, but their history is kept. To undo, click the enable icon on the same row.

### Sign-in codes (MFA) for each person
Staff accounts need a 6-digit code from their email after their password. It is **on for everyone by default**. Admins can turn it off for one person (for example, while they can't reach their email).

1. Go to **Users & Roles**.
2. Find the person. The **Sign-in code (MFA)** column shows **On** or **Off**.
3. Click the switch. Turning it **Off** asks you to confirm.

Good to know:
- You can't turn off your own code. Ask another admin.
- Only admins see this column. Every change is saved in the **Activity** log.
- If the page says codes are off for the whole site, the technical contact has set `MFA_EMAIL=off` on the server, and no one is asked for a code. See the runbook.
- Codes are sent by email only, never by text message.

---

## 7. The Field App (phones)

The Field App lets staff record visits, people served, business numbers, photos and stories **with no signal**, then sync later.

### Install on an Android phone
1. On the phone, open **Chrome** and go to **https://solomonrisecare.org/field**.
   (Admins and employees can also click **Install the Field App** on the **Field App** tab.)
2. If it says **Sign in first**, sign in with your SR&C account, then come back.
3. Tap **Install the App**, then **Install**.
   No button? Open Chrome's ⋮ menu and choose **Install app**.
4. Open **SR&C Field** from your home screen. It doesn't run in a normal browser tab.

(iPhone: open the page in **Safari**, tap **Share**, then **Add to Home Screen**.)

### Link it to your account (once)
1. Open the app with signal. It shows **Set Up This App** and links by itself.
2. If it says **Sign in with your SR&C staff account to link this app**, tap **Sign In to Link**, sign in, then come back to the app.
3. When it shows **Recording as** your name, you're ready. After this it works offline.

If it ever says **Not sent: this app needs linking again**, tap **Link Again**. Your saved entries are kept.

### Record an entry (works offline)
1. Choose the entry type, project and date. Location is captured automatically.
2. Add numbers, photos (with consent) and a note.
3. Tap **Save on This Phone**. It's safe on the phone even without signal.

### Sync
1. Open the ☰ menu and choose **Recent & sync**.
2. When you have signal, tap the big **SYNC** button. (It also syncs by itself when the phone reconnects.)
3. Each entry shows its sync status (**Waiting to sync**, **Edits pending sync**, synced) and review status (pending, approved, rejected).
4. If someone else changed the same entry, you'll be asked to **Choose a Version**: pick per field, or **Keep All Mine** / **Keep All Theirs**, then **Save My Choices**.

Entries arrive in **Field Entries** as **Pending review** until an admin approves them.

---

## 8. The three sign-off tasks

### A. Publish an update
1. Go to **Site Content**, click **New** and choose **News update**.
2. Type a title and click **Create Draft**.
3. Fill in **Title**, **Short summary** and **Update**. Add a photo with **Browse photos** and check its **Photo description**.
4. Click **Preview** and check the page.
5. Click **Publish**. You'll see "Published. Version 1 is now on the public site."

### B. Approve a field entry
1. Go to **Field Entries**.
2. Under **Pending review**, click **More** on the oldest entry.
3. Check the project, numbers, photos and consent.
4. Click **Approve**. The entry moves to **Approved** and now counts on the public site.

### C. Export the CRM (admins)
1. Go to **Inquiry CRM**.
2. Set filters if you want only some inquiries, then click **Apply Filters**.
3. Click **Export CSV**.
4. Open the downloaded file in Excel or Google Sheets. Store it somewhere private.

---

## 9. Calendar, Donations and Activity Log (quick reference)

- **Calendar** (`/admin/calendar`): calls booked from the inquiry form, two weeks at a time. Switch between **List View** and **Calendar View**. Click a name to open the inquiry. Admins can change call hours (**Save Hours**) and cancel calls.
- **Donations** (`/admin/donations`): gifts made through the Donate page. Admins can **Update** a gift's status (Pending, Received, Cancelled).
- **Activity Log** (`/admin/activity`): sign-ins, account changes and staff actions, newest first. Filter by event, person and date.

---

## 10. Troubleshooting

**I didn't get the sign-in code email.**
1. Check your **spam / junk** folder.
2. Wait a minute or two. Email can be slow.
3. On the code page, click **send a new code**. Only the newest code works.
4. Still nothing after 10 minutes? Click **Start Over**, or ask an admin or the technical contact.

**"Too many attempts" or "Too many wrong codes."**
Wait 15 minutes, or use **Forgot your password?**

**A field entry isn't showing on the website.**
It's probably still **Pending review**. Only **Approved** entries count. Check **Field Entries**. If it's not there at all, ask the field worker to open **Recent & sync** and tap **SYNC**.

**A photo isn't showing.**
- Consent may have been withdrawn (it shows "consent withdrawn" in the admin area).
- It may still be uploading from the field phone. The phone shows "photos waiting" until it has signal.
- On a website page, make sure you clicked **Publish**, not just saved a draft.

**My website change isn't live.**
Drafts don't show publicly. Open the item and click **Publish**. Only admins and editors can publish.

**I can't see a button mentioned here.**
Your account type may not allow it (see the table in section 1). Ask an admin.

**The AI Summary or AI draft says it's unavailable.**
Everything else still works. Write the reply yourself and tell the technical contact.
