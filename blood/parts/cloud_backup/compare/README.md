# Comparing backups to a server with LNReader

The reference is LNReader `40443a6c`. Both apps do the same on their own screens, against the same servers on this computer:

- Apache's WebDAV and MinIO, each in Docker with empty storage for every step
- a stand-in for LNReader's companion server, because that program is no longer published in a form that runs here; it answers the four addresses LNReader asks for

`servers.py` puts a gate before each, which writes down every request and can hand out a file slowly. All names, passwords and novels are made up.

Use an emulator with Android 15 that allows `adb root`. The app's data and the zip files in Downloads are wiped. On an x86_64 emulator this app stops at the first folder it lists, because of the ARM translation: see `BLOOD-ISSUES.md`.

```bash
python3 drive.py lnreader /tmp/cloud/lnreader --serial emulator-5554
python3 drive.py blood /tmp/cloud/blood --serial emulator-5554
diff /tmp/cloud/lnreader/steps.json /tmp/cloud/blood/steps.json
```

Each step begins in an app without data:

| Step                           | What it does                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `webdav`, `s3`                 | wrong password, HTTP warning, backup, the same name again, list, restore into an emptied app, delete, edit, disconnect             |
| `self host`                    | two wrong hosts, a name with a question mark, backup, and a restore of both formats                                                |
| `secrets`                      | searches every file of the app and the backups for the passwords, after connecting and after disconnecting, with a restart between |
| `changed webdav`, `changed s3` | lets a backup wait behind a slow restore while the same connection is entered again                                                |
| `one after another`            | connects S3 and the companion stand-in after WebDAV, then backs up to WebDAV and S3 with the kept passwords                        |

For `s3` the bucket also holds 1,005 other objects, so that a list needs two requests. `steps.json` has the words on the screen, the ends of the tasks and every request. Beside it stand pictures, each backup that was made, its contents, and every table and file the app held after a restore.
