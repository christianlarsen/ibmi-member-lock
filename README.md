# IBM i Member Lock

**Prototype.** Locks IBM i source members while they are edited in VS Code with [Code for IBM i](https://marketplace.visualstudio.com/items?itemName=HalcyonTechLtd.code-for-ibmi), so SEU, RDi or another VS Code can't change them at the same time.

## Why

Code for IBM i downloads a member, you edit it locally, and saving uploads it. In between, nothing on the IBM i holds the member: someone can edit it with SEU meanwhile, and whoever saves last silently overwrites the other's changes.

Locking the member from the connection's own server job isn't enough: if the network drops, the IBM i doesn't notice, and the lock stays orphaned for hours.

## How it works

- **On the IBM i**, a lock manager job (`LOCKMGR`, CL) holds the locks (`ALCOBJ ... *EXCLRD`) and keeps a table of who has what. It talks to VS Code through two data queues.
- **In VS Code**, this extension asks the lock manager to lock a member when it's opened in a tab, and to release it when the last tab is closed.
- A **heartbeat** every 30 s keeps the locks. If a VS Code disappears (network cut, crash, or a window closed before its locks could be released), the lock manager releases its locks after about 2–3 minutes.
- **Saving**: no lock level stops SEU and still lets Code for IBM i write the member, so the extension releases the lock just before saving and takes it again right after.
- If someone else has the member, it's opened **read only**, with a message saying who has it and since when (in your local time). Its **Retry** button locks the member and makes it editable once it's free.
- If the lock manager isn't installed or isn't running, the extension says so, offers to install or start it, and members can be edited without a lock meanwhile.

The status bar shows the open members by state: `$(lock)` locked, `$(eye)` read only, `$(warning)` not locked. Clicking it opens the log.

## Installation

The extension needs a small **lock manager** running on the IBM i: a CL program (`LOCKMGR`), a table (`MBRLOCKS`) and two data queues (`LOCKREQ`, `LOCKRSP`). They're installed once per IBM i, in **a library of their own**: not one with the source files to be locked, so the tool stays apart from the code it protects. The examples use `MBRLOCK`; any name will do.

### From VS Code (recommended)

1. Connect to the IBM i with Code for IBM i.
2. Run **IBM i Member Lock: Install or Update the Lock Manager on IBM i** from the command palette. If the lock manager isn't installed, the extension also offers this when a member is opened.
3. Give the library. The command creates it if it doesn't exist, creates the data queues and the table, copies the CL source to `<library>/QCLSRC(LOCKMGR)`, compiles it and starts the `LOCKMGR` job. It also sets **`ibmi-member-lock.library`** to that library.

Run it again to update the lock manager after a new version of the extension: a running one is stopped and started again.

The `LOCKMGR` job runs under the user profile of whoever starts it. Other users only need the setting `ibmi-member-lock.library` (if the library isn't `MBRLOCK`).

Other commands: **Start the Lock Manager** (the extension also offers it when it isn't running), **Stop the Lock Manager** (releases every lock, for every user) and **Show Log**.

Only one lock manager runs per library: it holds its data area `LOCKMGR` (created at start) while it runs, and a second one ends at once.

### By hand

1. Create the library, the data queues and the table (`ibmi/MBRLOCKS.sql` names the library `MBRLOCK`: change it if you use another one):
   ```
   CRTLIB LIB(MBRLOCK) TEXT('IBM i Member Lock')
   CRTDTAQ DTAQ(MBRLOCK/LOCKREQ) MAXLEN(128) TEXT('Member lock manager: requests')
   CRTDTAQ DTAQ(MBRLOCK/LOCKRSP) MAXLEN(128) SEQ(*KEYED) KEYLEN(16) TEXT('Member lock manager: replies')
   RUNSQLSTM SRCSTMF('/path/to/MBRLOCKS.sql') COMMIT(*NONE)
   ```
2. Copy `ibmi/LOCKMGR.clle` into a source member and compile it, with the library in the library list (the program's `DCLF` needs the table):
   ```
   CRTSRCPF FILE(MBRLOCK/QCLSRC) RCDLEN(112) TEXT('IBM i Member Lock sources')
   ADDPFM FILE(MBRLOCK/QCLSRC) MBR(LOCKMGR) SRCTYPE(CLLE) TEXT('Member lock manager')
   ADDLIBLE LIB(MBRLOCK)
   CRTBNDCL PGM(MBRLOCK/LOCKMGR) SRCFILE(MBRLOCK/QCLSRC) SRCMBR(LOCKMGR)
   ```
3. Start it, with the library as its parameter:
   ```
   SBMJOB CMD(CALL PGM(MBRLOCK/LOCKMGR) PARM('MBRLOCK')) JOB(LOCKMGR) LOG(4 00 *SECLVL)
   ```
   To end it, send it `STOP` from an SQL editor:
   ```sql
   CALL QSYS2.SEND_DATA_QUEUE(MESSAGE_DATA => RPAD('STOP', 10), DATA_QUEUE => 'LOCKREQ', DATA_QUEUE_LIBRARY => 'MBRLOCK');
   ```

### Starting it with the system (optional)

The lock manager is started from VS Code or with `SBMJOB`, so after an IPL someone has to start it again (the extension offers it). To have it started automatically, a system administrator can add it as an autostart job of a subsystem; this needs `*JOBCTL` authority and isn't done by the extension. For example:

```
CRTJOBD JOBD(MBRLOCK/LOCKMGR) RQSDTA('CALL PGM(MBRLOCK/LOCKMGR) PARM(''MBRLOCK'')') LOG(4 00 *SECLVL) TEXT('IBM i Member Lock')
ADDAJE SBSD(QSYS/QBATCH) JOB(LOCKMGR) JOBD(MBRLOCK/LOCKMGR)
```

### Authorities

- **Users of the extension**: `*USE` on the library, `*CHANGE` on the data queues `LOCKREQ` and `LOCKRSP`, and `*USE` on the data area `LOCKMGR` and on `QSYS2.OBJECT_LOCK_INFO` (to tell whether the lock manager is running).
- **The user profile the lock manager runs under**: `*CHANGE` on the table and the data queues, and `*USE` on the source files to be locked (and their libraries), to `ALCOBJ` their members.
- **Whoever installs it**: authority to create the library (or objects in it) and to compile.

### Requirements

IBM i with the SQL services `QSYS2.SEND_DATA_QUEUE` and `QSYS2.RECEIVE_DATA_QUEUE` (tested on 7.5), and Code for IBM i in VS Code.

## Repository

| Path | Contents |
|---|---|
| `src/` | The VS Code extension |
| `ibmi/` | The lock manager (CL program) and its table (SQL) |

## License

MIT
