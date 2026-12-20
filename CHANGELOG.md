# Changelog
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

## [0.1.0] - 2026-12-20
### Added
- First preview release.
- Members opened with Code for IBM i are locked on the IBM i (`ALCOBJ *EXCLRD`) by a lock manager job, so SEU or another VS Code can't change them while they're open. The lock is released when the tab is closed, and around each save so Code for IBM i can write the member.
- A member someone else has opens read only, with who has it and since when, and a **Retry** button.
- Heartbeat: if VS Code is closed or the connection is lost, the lock manager releases its locks after about 2–3 minutes. If the lock manager is restarted, the locks are asked for again.
- Status bar with the open members by state (locked, read only, not locked), and a log (**Show Log**).
- Commands to **Install or Update the Lock Manager on IBM i**, **Start** and **Stop** it. When it isn't installed or running, the extension says so and offers to install or start it.
- Setting `ibmi-member-lock.library`: the library of the lock manager's objects (default `MBRLOCK`).
