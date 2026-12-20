/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    states/state.ts
*/

import * as vscode from 'vscode';
import type { MinimalIBMiConnection } from '../ibmi-member-lock.ibmi/ibmi-member-lock.ibmi-integration';
import type { MemberRef } from '../ibmi-member-lock.utils/ibmi-member-lock.member-uri';
import type { LockManagerStatus } from '../ibmi-member-lock.ibmi/ibmi-member-lock.lock-manager-setup';

/** What happened to a member's lock request. */
export interface MemberLock {
    member: MemberRef;
    /** locked: the lock manager holds it for us. denied: someone else has it (opened read only).
     *  error: the lock manager didn't answer (edited without a lock, retried on each heartbeat). */
    state: 'locked' | 'denied' | 'error';
    /** Between SAVEBEGIN and SAVEEND: the lock is released for Code for i to write the member. */
    saving: boolean;
    /** Locks it again if the save never reports back (e.g. it failed). */
    saveTimeout?: NodeJS.Timeout;
};

export class ExtensionState {

    static context: vscode.ExtensionContext;
    /** One per VS Code window: the lock manager groups the locks (and the heartbeat) by it. */
    static sessionId: string;
    /** The members with a lock request, by key LIB/FILE(MBR). */
    static locks = new Map<string, MemberLock>();
    /** The connection the locks were asked on: a new one (reconnection) asks for them again. */
    static lastConnection: MinimalIBMiConnection | undefined;
    /** The "lock manager not answering" warning is shown once per session. */
    static lockManagerWarned = false;
    /** Last known state of the lock manager on the connected IBM i; undefined = check it again. */
    static lockManagerStatus: LockManagerStatus | undefined;
    /** "Not installed" / "not running" is shown once per connection. */
    static lockManagerNotified = false;
    static heartbeatInterval: NodeJS.Timeout | undefined;
    static reconcileTimeout: NodeJS.Timeout | undefined;

    static clearTimers() {
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = undefined;
        };
        if (this.reconcileTimeout) {
            clearTimeout(this.reconcileTimeout);
            this.reconcileTimeout = undefined;
        };
        this.clearSaveTimeouts();
    };

    static clearSaveTimeouts() {
        for (const memberLock of this.locks.values()) {
            clearTimeout(memberLock.saveTimeout);
        };
    };
};
