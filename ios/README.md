# Log Notes for iPhone

A small app that opens the live site, so site changes arrive without a new app. A new IPA is only needed when something in this folder changes.

- `LogNotes/LogViewController.swift` is the app. `LogNotes/bridge.js` passes downloads to the share sheet.
- `LogNotesTests/` runs inside the app in a simulator, against the live site, logged out.
- To put it on an iPhone: in Xcode, open `LogNotes.xcodeproj`, choose your Team under Signing & Capabilities, choose the iPhone and press Run. After a change here, choose Integrate > Pull, then Run.
- Choosing a Team changes `project.pbxproj` on that Mac only. Don't commit it, and avoid other changes to that file, so Pull keeps working.
- **Build iPhone app** in the Actions tab, started by hand, tests it and builds `LogNotes.ipa` on GitHub's Macs. The file goes into the draft release "Test builds", which only the repo's owner sees.
- The IPA is unsigned, so nothing private is stored here. Sideloadly signs it with your own Apple ID when it installs it. With a free Apple ID the app stops opening after 7 days, until it's installed again.
