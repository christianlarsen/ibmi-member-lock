/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    ibmi-member-lock.lock-manager-setup.ts
*/

import * as fs from 'fs';
import * as path from 'path';
import { MinimalIBMiConnection } from './ibmi-member-lock.ibmi-integration';
import { sendRequest } from './ibmi-member-lock.lock-manager';
import { ExtensionState } from '../ibmi-member-lock.states/state';
import { logLine } from '../ibmi-member-lock.utils/ibmi-member-lock.log';

/**
 * Installs, starts and stops the lock manager on the IBM i, and tells whether it's running.
 *
 * Everything runs through the connection's SQL job (QSYS2.QCMDEXC for CL commands): it's one job
 * that lasts, so ADDLIBLE before the compile and the QTEMP alias used to write the source stay
 * in effect between statements. The CL source and the table's SQL ship with the extension
 * (folder ibmi/).
 */

/** not-installed: some object is missing. stopped: installed, not running. running: holds its data area. */
export type LockManagerStatus = 'not-installed' | 'stopped' | 'running';

/** The objects the lock manager needs in its library (its data area LOCKMGR it creates itself). */
const REQUIRED_OBJECTS: { name: string; type: string }[] = [
    { name: 'LOCKREQ', type: '*DTAQ' },
    { name: 'LOCKRSP', type: '*DTAQ' },
    { name: 'MBRLOCKS', type: '*FILE' },
    { name: 'LOCKMGR', type: '*PGM' }
];

/** Source file and member the CL source is copied to before compiling. */
const SOURCE_FILE = 'QCLSRC';
const SOURCE_MEMBER = 'LOCKMGR';

/** Rows per INSERT when writing the source member. */
const SOURCE_ROWS_PER_INSERT = 50;

/** A valid IBM i (system) name: what the library setting and the install prompt accept. */
export function isValidLibraryName(name: string): boolean {
    return /^[A-Z$#@][A-Z0-9_$#@.]{0,9}$/.test(name.toUpperCase());
};

/**
 * Whether the lock manager is installed in the library and running. Running is told by the lock
 * on its data area (LOCKMGR holds it *EXCL while it runs), so it needs no request to the queues.
 */
export async function getLockManagerStatus(connection: MinimalIBMiConnection, library: string): Promise<LockManagerStatus> {
    const missing = await getMissingObjects(connection, library);
    if (missing.length > 0) {
        return 'not-installed';
    };
    const rows = await connection.runSQL(
        `SELECT COUNT(*) AS LOCKS FROM QSYS2.OBJECT_LOCK_INFO ` +
        `WHERE SYSTEM_OBJECT_SCHEMA = ? AND SYSTEM_OBJECT_NAME = 'LOCKMGR' AND OBJECT_TYPE = '*DTAARA'`,
        { bindings: [library] }
    );
    return Number(rows[0]?.LOCKS ?? 0) > 0 ? 'running' : 'stopped';
};

/** The required objects not found in the library (all of them if the library doesn't exist). */
async function getMissingObjects(connection: MinimalIBMiConnection, library: string): Promise<string[]> {
    const all = REQUIRED_OBJECTS.map(object => `${object.name} ${object.type}`);
    if (!await objectExists(connection, 'QSYS', library, '*LIB')) {
        return all;
    };
    const rows = await connection.runSQL(
        `SELECT TRIM(OBJNAME) AS NAME, TRIM(OBJTYPE) AS TYPE FROM TABLE(QSYS2.OBJECT_STATISTICS(?, '*DTAQ *FILE *PGM'))`,
        { bindings: [library] }
    );
    const found = new Set(rows.map(row => `${row.NAME} ${row.TYPE}`));
    return all.filter(object => !found.has(object));
};

async function objectExists(connection: MinimalIBMiConnection, library: string, name: string, type: string): Promise<boolean> {
    const rows = await connection.runSQL(
        `SELECT COUNT(*) AS FOUND FROM TABLE(QSYS2.OBJECT_STATISTICS(?, ?, ?))`,
        { bindings: [library, type, name] }
    );
    return Number(rows[0]?.FOUND ?? 0) > 0;
};

/** Runs a CL command in the connection's SQL job. Throws with the IBM i's message if it fails. */
async function runCl(connection: MinimalIBMiConnection, command: string) {
    logLine(`> ${command}`);
    await connection.runSQL(`CALL QSYS2.QCMDEXC(?)`, { bindings: [command] });
};

/**
 * Installs (or updates) the lock manager in the library and starts it:
 * library, data queues and table if missing; the CL source copied to <lib>/QCLSRC(LOCKMGR) and
 * compiled; then started. A running lock manager is stopped first (an update). The job runs under
 * the user profile of whoever installs it.
 */
export async function installLockManager(
    connection: MinimalIBMiConnection,
    library: string,
    report: (step: string) => void
) {
    const extensionPath = ExtensionState.context.extensionPath;

    report(`Library ${library}`);
    if (!await objectExists(connection, 'QSYS', library, '*LIB')) {
        await runCl(connection, `CRTLIB LIB(${library}) TEXT('IBM i Member Lock')`);
    };

    if (await getLockManagerStatus(connection, library) === 'running') {
        report('Stopping the running lock manager');
        await stopLockManager(connection, library);
    };

    report('Data queues');
    if (!await objectExists(connection, library, 'LOCKREQ', '*DTAQ')) {
        await runCl(connection, `CRTDTAQ DTAQ(${library}/LOCKREQ) MAXLEN(128) TEXT('Member lock manager: requests')`);
    };
    if (!await objectExists(connection, library, 'LOCKRSP', '*DTAQ')) {
        await runCl(connection, `CRTDTAQ DTAQ(${library}/LOCKRSP) MAXLEN(128) SEQ(*KEYED) KEYLEN(16) TEXT('Member lock manager: replies')`);
    };

    report('Table MBRLOCKS');
    if (!await objectExists(connection, library, 'MBRLOCKS', '*FILE')) {
        const tableSql = fs.readFileSync(path.join(extensionPath, 'ibmi', 'MBRLOCKS.sql'), 'utf8')
            .split(/\r?\n/)
            .filter(line => !line.trim().startsWith('--'))
            .join('\n')
            .replace(/\bMBRLOCK\.MBRLOCKS\b/g, `${library}.MBRLOCKS`)
            .replace(/;\s*$/, '')
            .trim();
        await connection.runSQL(tableSql);
    };

    report('Source of the program');
    await writeSource(connection, library, fs.readFileSync(path.join(extensionPath, 'ibmi', 'LOCKMGR.clle'), 'utf8'));

    report('Compiling LOCKMGR');
    await compile(connection, library);

    report('Starting the lock manager');
    await startLockManager(connection, library);
};

/** Copies the CL source into <lib>/QCLSRC(LOCKMGR), creating the file and the member if missing. */
async function writeSource(connection: MinimalIBMiConnection, library: string, source: string) {
    if (!await objectExists(connection, library, SOURCE_FILE, '*FILE')) {
        await runCl(connection, `CRTSRCPF FILE(${library}/${SOURCE_FILE}) RCDLEN(112) TEXT('IBM i Member Lock sources')`);
    };
    const members = await connection.runSQL(
        `SELECT COUNT(*) AS FOUND FROM QSYS2.SYSPARTITIONSTAT ` +
        `WHERE SYSTEM_TABLE_SCHEMA = ? AND SYSTEM_TABLE_NAME = ? AND SYSTEM_TABLE_MEMBER = ?`,
        { bindings: [library, SOURCE_FILE, SOURCE_MEMBER] }
    );
    if (Number(members[0]?.FOUND ?? 0) === 0) {
        await runCl(connection, `ADDPFM FILE(${library}/${SOURCE_FILE}) MBR(${SOURCE_MEMBER}) SRCTYPE(CLLE) TEXT('Member lock manager')`);
    };

    const alias = 'QTEMP.MBRLOCKSRC';
    await connection.runSQL(`CREATE OR REPLACE ALIAS ${alias} FOR ${library}.${SOURCE_FILE}(${SOURCE_MEMBER})`);
    try {
        await connection.runSQL(`DELETE FROM ${alias}`);
        const lines = source.replace(/\r/g, '').replace(/\n$/, '').split('\n');
        for (let start = 0; start < lines.length; start += SOURCE_ROWS_PER_INSERT) {
            const chunk = lines.slice(start, start + SOURCE_ROWS_PER_INSERT);
            const bindings: (string | number)[] = [];
            chunk.forEach((line, index) => bindings.push(start + index + 1, line));
            await connection.runSQL(
                `INSERT INTO ${alias} (SRCSEQ, SRCDAT, SRCDTA) VALUES ` + chunk.map(() => '(?, 0, ?)').join(', '),
                { bindings }
            );
        };
    } finally {
        await connection.runSQL(`DROP ALIAS ${alias}`).catch(() => undefined);
    };
};

/** Compiles LOCKMGR. Its DCLF needs the table, so the library goes in the library list meanwhile. */
async function compile(connection: MinimalIBMiConnection, library: string) {
    let added = false;
    try {
        await runCl(connection, `ADDLIBLE LIB(${library})`);
        added = true;
    } catch {
        // Already in the library list
    };
    try {
        await runCl(connection, `CRTBNDCL PGM(${library}/LOCKMGR) SRCFILE(${library}/${SOURCE_FILE}) SRCMBR(${SOURCE_MEMBER}) REPLACE(*YES)`);
    } catch (error: any) {
        throw new Error(`The compile failed (see the spooled file LOCKMGR): ${error?.message ?? error}`);
    } finally {
        if (added) {
            await runCl(connection, `RMVLIBLE LIB(${library})`).catch(() => undefined);
        };
    };
};

/** Submits the lock manager job (it ends at once if one is already running for the library). */
export async function startLockManager(connection: MinimalIBMiConnection, library: string) {
    await runCl(connection, `SBMJOB CMD(CALL PGM(${library}/LOCKMGR) PARM('${library}')) JOB(LOCKMGR) LOG(4 00 *SECLVL)`);
    if (!await waitForStatus(connection, library, 'running', 15)) {
        throw new Error('The LOCKMGR job was submitted but isn\'t running. Check its job log (WRKSBMJOB) and the job queue.');
    };
};

/** Sends STOP and waits for the lock manager to end (it reads its queue every 10 s at most). */
export async function stopLockManager(connection: MinimalIBMiConnection, library: string) {
    await sendRequest(connection, 'STOP', undefined, 0, library);
    if (!await waitForStatus(connection, library, 'stopped', 20)) {
        throw new Error('The lock manager didn\'t end after STOP. End the LOCKMGR job by hand (WRKACTJOB).');
    };
};

async function waitForStatus(connection: MinimalIBMiConnection, library: string, wanted: LockManagerStatus, seconds: number): Promise<boolean> {
    for (let waited = 0; waited < seconds; waited++) {
        if (await getLockManagerStatus(connection, library) === wanted) {
            return true;
        };
        await new Promise(resolve => setTimeout(resolve, 1000));
    };
    return false;
};
