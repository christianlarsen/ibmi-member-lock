-- Lock table of the LOCKMGR lock manager (prototype)
-- Create it in the lock manager's library (MBRLOCK here: change it if you use another one).
-- One row per locked member.
-- STATE: L = locked, S = saving (lock released for a moment)
-- EXPIRED: internal, used by the lock manager to release sessions with no heartbeat
-- SINCETXT: lock time, HH:MM in UTC (shown in BUSY replies); LOCKSINCE and LASTBEAT are in system time

CREATE TABLE MBRLOCK.MBRLOCKS (
  SESSIONID CHAR(16)  NOT NULL,
  MBRLIB    CHAR(10)  NOT NULL,
  MBRFILE   CHAR(10)  NOT NULL,
  MBRNAME   CHAR(10)  NOT NULL,
  USERNAME  CHAR(10)  NOT NULL,
  STATE     CHAR(1)   NOT NULL DEFAULT 'L',
  EXPIRED   CHAR(1)   NOT NULL DEFAULT 'N',
  SINCETXT  CHAR(5)   NOT NULL DEFAULT ' ',
  LOCKSINCE TIMESTAMP NOT NULL DEFAULT CURRENT TIMESTAMP,
  LASTBEAT  TIMESTAMP NOT NULL DEFAULT CURRENT TIMESTAMP
);
