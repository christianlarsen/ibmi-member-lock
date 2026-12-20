/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    ibmi-member-lock.lock-manager.ts
*/

import * as vscode from 'vscode';
import { MinimalIBMiConnection } from './ibmi-member-lock.ibmi-integration';
import { MemberRef } from '../ibmi-member-lock.utils/ibmi-member-lock.member-uri';
import { ExtensionState } from '../ibmi-member-lock.states/state';

/**
 * Talks to the lock manager job (LOCKMGR, ibmi/LOCKMGR.clle) through two data queues:
 *   LOCKREQ: requests, 128 bytes in fixed positions
 *            command(10) request id(16) session id(16) library(10) file(10) member(10) user(10)
 *   LOCKRSP: replies, keyed by the request id (16)
 *            status(10) text(118)
 * HEARTBEAT's reply text is the number of members the lock manager holds for the session. STOP has no reply.
 */

export type LockCommand = 'LOCK' | 'UNLOCK' | 'SAVEBEGIN' | 'SAVEEND' | 'HEARTBEAT' | 'STOP';
export type LockStatus = 'OK' | 'BUSY' | 'LOST' | 'ERROR' | 'TIMEOUT';

export interface LockReply {
    status: LockStatus;
    text: string;
};

/** Seconds to wait for a reply, by default. */
const DEFAULT_WAIT_SECONDS = 5;

let requestCounter = 0;

/**
 * Sends a request to the lock manager and, unless waitSeconds is 0, waits for its reply.
 * Never throws: a failure comes back as status ERROR (or TIMEOUT when no reply arrives in time).
 * The library is the setting's, unless given (the install command works on the one it installs).
 */
export async function sendRequest(
    connection: MinimalIBMiConnection,
    command: LockCommand,
    member?: MemberRef,
    waitSeconds: number = DEFAULT_WAIT_SECONDS,
    library: string = getLockManagerLibrary()
): Promise<LockReply> {
    // Unique across sessions: the first 8 characters of the session id and a counter
    const requestId = (ExtensionState.sessionId.substring(0, 8) + (++requestCounter).toString(36).padStart(8, '0')).toUpperCase();
    const message =
        pad(command, 10) + pad(requestId, 16) + pad(ExtensionState.sessionId, 16) +
        pad(member?.library, 10) + pad(member?.file, 10) + pad(member?.member, 10) +
        pad(connection.currentUser, 10);

    try {
        await connection.runSQL(
            `CALL QSYS2.SEND_DATA_QUEUE(MESSAGE_DATA => ?, DATA_QUEUE => 'LOCKREQ', DATA_QUEUE_LIBRARY => ?)`,
            { bindings: [message, library] }
        );

        if (waitSeconds <= 0) {
            return { status: 'OK', text: '' };
        };

        const rows = await connection.runSQL(
            `SELECT MESSAGE_DATA FROM TABLE(QSYS2.RECEIVE_DATA_QUEUE(` +
            `DATA_QUEUE => 'LOCKRSP', DATA_QUEUE_LIBRARY => ?, ` +
            `KEY_DATA => ?, KEY_ORDER => 'EQ', WAIT_TIME => ?))`,
            { bindings: [library, pad(requestId, 16), waitSeconds] }
        );

        if (rows.length === 0) {
            return { status: 'TIMEOUT', text: `no reply in ${waitSeconds} s` };
        };
        const data = String(rows[0].MESSAGE_DATA ?? '');
        return { status: data.substring(0, 10).trim() as LockStatus, text: utcTimesToLocal(data.substring(10).trim()) };
    } catch (error: any) {
        return { status: 'ERROR', text: String(error?.message ?? error) };
    };
};

/** The library of the lock manager's objects (data queues, table, program), from the settings. */
export function getLockManagerLibrary(): string {
    const configuration = vscode.workspace.getConfiguration('ibmi-member-lock');
    return (configuration.get<string>('library') || 'MBRLOCK').toUpperCase();
};

/**
 * The lock manager gives times in UTC ("since 17:37 UTC"), as the IBM i and its users may be in
 * different time zones: shows them in this computer's local time ("since 18:37").
 * A lock taken late in the evening UTC is assumed to be from yesterday if that time is still to come today.
 */
function utcTimesToLocal(text: string): string {
    return text.replace(/\b(\d{2}):(\d{2}) UTC\b/g, (match, hours: string, minutes: string) => {
        const now = new Date();
        const time = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), Number(hours), Number(minutes)));
        if (time.getTime() > now.getTime()) {
            time.setUTCDate(time.getUTCDate() - 1);
        };
        return time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    });
};

/** Upper case, padded with blanks (or cut) to the given length. */
function pad(value: string | undefined, length: number): string {
    return (value ?? '').toUpperCase().padEnd(length).substring(0, length);
};
