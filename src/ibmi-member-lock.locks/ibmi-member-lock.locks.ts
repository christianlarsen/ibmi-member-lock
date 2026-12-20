/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    ibmi-member-lock.locks.ts
*/

import * as vscode from 'vscode';
import { ExtensionState, MemberLock } from '../ibmi-member-lock.states/state';
import { getIBMiConnection, MinimalIBMiConnection } from '../ibmi-member-lock.ibmi/ibmi-member-lock.ibmi-integration';
import { getLockManagerLibrary, sendRequest } from '../ibmi-member-lock.ibmi/ibmi-member-lock.lock-manager';
import { getLockManagerStatus, LockManagerStatus } from '../ibmi-member-lock.ibmi/ibmi-member-lock.lock-manager-setup';
import { getOpenMembers, MemberRef } from '../ibmi-member-lock.utils/ibmi-member-lock.member-uri';
import { logLine } from '../ibmi-member-lock.utils/ibmi-member-lock.log';
import { updateStatusBar } from '../ibmi-member-lock.utils/ibmi-member-lock.status-bar';

export const HEARTBEAT_MILLISECONDS = 30_000;
/** VS Code gives onWillSaveTextDocument about 1.5 s: past this, the save goes on without waiting. */
const SAVEBEGIN_BUDGET_MILLISECONDS = 1_200;
/** If the save never reports back (it failed), the member is locked again after this. */
const SAVE_FALLBACK_MILLISECONDS = 15_000;

/**
 * Every request to the lock manager goes through this queue, one after another, so a lock
 * and its unlock (or a save) never cross.
 */
let queue: Promise<unknown> = Promise.resolve();
export function runInQueue<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
};

/**
 * Brings the locks in line with the editor tabs: locks the members just opened (and retries
 * those the lock manager didn't answer for), unlocks those no longer open.
 */
export async function reconcileLocks() {
    const connection = getIBMiConnection();
    if (!connection) {
        if (ExtensionState.locks.size > 0) {
            logLine('Disconnected: the lock manager will release the locks when the heartbeat stops.');
            ExtensionState.clearSaveTimeouts();
            ExtensionState.locks.clear();
        };
        ExtensionState.lastConnection = undefined;
        updateStatusBar();
        return;
    };

    if (connection !== ExtensionState.lastConnection) {
        // New connection or reconnection: ask for every lock again (LOCK is idempotent for the same session)
        if (ExtensionState.lastConnection) {
            logLine('Reconnected: asking for the locks again.');
        };
        ExtensionState.lastConnection = connection;
        ExtensionState.locks.clear();
        ExtensionState.lockManagerStatus = undefined;
        ExtensionState.lockManagerNotified = false;
    };

    const openMembers = getOpenMembers();

    // Lock manager known not to be installed or running: no requests (each would wait for its
    // timeout); the members are edited without a lock, and it's checked again on each heartbeat.
    // When its state isn't known (e.g. a new connection), LOCK is sent straight away, the quickest
    // way to lock a member just opened, and the state is only checked if it fails.
    if (openMembers.size > 0 && isLockManagerKnownDown() && !await isLockManagerRunning(connection)) {
        for (const [key, member] of openMembers) {
            const memberLock = ExtensionState.locks.get(key);
            if (!memberLock) {
                ExtensionState.locks.set(key, { member, state: 'error', saving: false });
            } else if (!memberLock.saving) {
                memberLock.state = 'error';
            };
        };
        for (const key of [...ExtensionState.locks.keys()]) {
            if (!openMembers.has(key)) {
                clearTimeout(ExtensionState.locks.get(key)?.saveTimeout);
                ExtensionState.locks.delete(key);
            };
        };
        updateStatusBar();
        return;
    };

    for (const [key, member] of openMembers) {
        const memberLock = ExtensionState.locks.get(key);
        if (!memberLock || memberLock.state === 'error') {
            if (isLockManagerKnownDown()) {
                // A LOCK just now found it isn't running: the rest aren't asked for
                ExtensionState.locks.set(key, { member, state: 'error', saving: false });
                continue;
            };
            await lockMember(connection, member);
        };
    };

    for (const [key, memberLock] of [...ExtensionState.locks]) {
        if (!openMembers.has(key)) {
            ExtensionState.locks.delete(key);
            clearTimeout(memberLock.saveTimeout);
            if (memberLock.state === 'locked') {
                const reply = await sendRequest(connection, 'UNLOCK', memberLock.member);
                logLine(`UNLOCK ${key} -> ${reply.status} ${reply.text}`);
            };
        };
    };

    updateStatusBar();
};

/** The last check found the lock manager not installed or not running. */
function isLockManagerKnownDown(): boolean {
    return ExtensionState.lockManagerStatus !== undefined && ExtensionState.lockManagerStatus !== 'running';
};

/**
 * Whether the lock manager is installed and running, checked on the IBM i (unless already known
 * to be running). If not, tells the user once per connection, with a button to install or start
 * it. If the check itself fails (e.g. no authority to see the locks), it's taken as running and
 * the requests tell.
 */
async function isLockManagerRunning(connection: MinimalIBMiConnection): Promise<boolean> {
    if (ExtensionState.lockManagerStatus === 'running') {
        return true;
    };
    const library = getLockManagerLibrary();
    let status: LockManagerStatus;
    try {
        status = await getLockManagerStatus(connection, library);
    } catch (error: any) {
        logLine(`Couldn't check the lock manager in ${library}: ${error?.message ?? error}`);
        return true;
    };
    if (status !== ExtensionState.lockManagerStatus) {
        logLine(`Lock manager in ${library}: ${status}`);
    };
    ExtensionState.lockManagerStatus = status;

    if (status !== 'running' && !ExtensionState.lockManagerNotified) {
        ExtensionState.lockManagerNotified = true;
        notifyLockManagerNotRunning(status, library);
    };
    return status === 'running';
};

/** "Not installed" (Install, Settings) or "not running" (Start). Not awaited: the queue mustn't wait for the user. */
function notifyLockManagerNotRunning(status: LockManagerStatus, library: string) {
    const message = status === 'not-installed'
        ? `IBM i Member Lock: the lock manager isn't installed in library ${library}. Members are edited without a lock.`
        : `IBM i Member Lock: the lock manager isn't running (library ${library}). Members are edited without a lock.`;
    const actions = status === 'not-installed' ? ['Install', 'Settings'] : ['Start'];
    vscode.window.showWarningMessage(message, ...actions).then(choice => {
        switch (choice) {
            case 'Install':
                vscode.commands.executeCommand('ibmi-member-lock.install');
                break;
            case 'Start':
                vscode.commands.executeCommand('ibmi-member-lock.start');
                break;
            case 'Settings':
                vscode.commands.executeCommand('workbench.action.openSettings', 'ibmi-member-lock.library');
                break;
        };
    });
};

/** Asks the lock manager for a member. If someone else has it, the editor is made read only. */
async function lockMember(connection: MinimalIBMiConnection, member: MemberRef) {
    const started = Date.now();
    const reply = await sendRequest(connection, 'LOCK', member);
    logLine(`LOCK ${member.key} -> ${reply.status} ${reply.text} (${Date.now() - started} ms)`);

    switch (reply.status) {
        case 'OK':
            ExtensionState.locks.set(member.key, { member, state: 'locked', saving: false });
            break;

        case 'BUSY':
            ExtensionState.locks.set(member.key, { member, state: 'denied', saving: false });
            await makeEditorReadOnly(member.uri);
            offerRetry(member, reply.text);
            break;

        default:
            ExtensionState.locks.set(member.key, { member, state: 'error', saving: false });
            // Not installed or not running? Then the user is told so (with Install or Start)
            ExtensionState.lockManagerStatus = undefined;
            if (!await isLockManagerRunning(connection)) {
                break;
            };
            // Running, but not answering
            if (!ExtensionState.lockManagerWarned) {
                ExtensionState.lockManagerWarned = true;
                vscode.window.showWarningMessage(
                    `IBM i Member Lock: the lock manager isn't answering (${reply.status} ${reply.text}). ` +
                    `Members can be edited, but without a lock. Retrying every ${HEARTBEAT_MILLISECONDS / 1000} s.`
                );
            };
    };
};

/**
 * Tells the user who has the member. The Retry button keeps the message on screen (VS Code hides
 * messages without buttons after a few seconds) and, once the other user has released the member,
 * locks it and makes the editor editable again. Not awaited: the queue mustn't wait for the user.
 */
function offerRetry(member: MemberRef, reason: string) {
    vscode.window.showWarningMessage(`${member.key}: ${reason}. Opened read only.`, 'Retry').then(choice => {
        if (choice === 'Retry') {
            runInQueue(() => retryLock(member));
        };
    });
};

/** Retry from the read only message: if the member is free now, it's locked and made editable. */
async function retryLock(member: MemberRef) {
    const connection = getIBMiConnection();
    const memberLock = ExtensionState.locks.get(member.key);
    if (!connection || !memberLock || memberLock.state !== 'denied') {
        // Closed meanwhile, or already sorted out
        return;
    };

    const reply = await sendRequest(connection, 'LOCK', member);
    logLine(`LOCK (retry) ${member.key} -> ${reply.status} ${reply.text}`);
    if (reply.status === 'OK') {
        memberLock.state = 'locked';
        updateStatusBar();
        await makeEditorEditable(member.uri);
        vscode.window.showInformationMessage(`${member.key}: locked for you. It can be edited now.`);
    } else if (reply.status === 'BUSY') {
        offerRetry(member, reply.text);
    } else {
        vscode.window.showWarningMessage(`${member.key}: couldn't lock it (${reply.status} ${reply.text}).`);
    };
};

/**
 * Tells the lock manager this session is alive, so it keeps its locks. The reply says how many
 * members it holds for the session: fewer than ours means some were released (the heartbeat
 * stopped for too long, e.g. a network cut, or the lock manager was restarted), so they're
 * forgotten here and the reconcile that follows asks for them again.
 */
export async function sendHeartbeat() {
    const connection = getIBMiConnection();
    if (!connection || connection !== ExtensionState.lastConnection) {
        return;
    };
    const lockedHere = [...ExtensionState.locks.values()].filter(memberLock => memberLock.state === 'locked');
    if (lockedHere.length === 0) {
        return;
    };

    const reply = await sendRequest(connection, 'HEARTBEAT');
    if (reply.status !== 'OK') {
        logLine(`HEARTBEAT -> ${reply.status} ${reply.text}`);
        // Maybe it stopped: the reconcile that follows checks it again
        ExtensionState.lockManagerStatus = undefined;
        return;
    };
    const heldByLockManager = parseInt(reply.text, 10);
    if (!isNaN(heldByLockManager) && heldByLockManager < lockedHere.length) {
        logLine(`HEARTBEAT: the lock manager holds ${heldByLockManager} of our ${lockedHere.length} members; asking for them again`);
        for (const memberLock of lockedHere) {
            if (!memberLock.saving) {
                ExtensionState.locks.delete(memberLock.member.key);
            };
        };
    };
};

/**
 * Before a save: no lock level stops SEU and still lets Code for i write the member, so the lock is
 * released (SAVEBEGIN) and taken again after the save (SAVEEND). The member stays ours in the lock
 * manager's table meanwhile, so another VS Code can't take it.
 */
export function beginSave(event: vscode.TextDocumentWillSaveEvent, member: MemberRef) {
    const memberLock = ExtensionState.locks.get(member.key);
    const connection = getIBMiConnection();
    if (!memberLock || memberLock.state !== 'locked' || memberLock.saving || !connection) {
        return;
    };

    memberLock.saving = true;
    const started = Date.now();
    let budgetTimeout: NodeJS.Timeout | undefined;
    const release = runInQueue(() => sendRequest(connection, 'SAVEBEGIN', member)).then(reply => {
        clearTimeout(budgetTimeout);
        logLine(`SAVEBEGIN ${member.key} -> ${reply.status} ${reply.text} (${Date.now() - started} ms)`);
    });
    // Never past VS Code's time budget: if the lock manager is slow, the save goes on (it may fail, and can be retried)
    const budget = new Promise<void>(resolve => {
        budgetTimeout = setTimeout(() => {
            logLine(`SAVEBEGIN ${member.key}: no reply in ${SAVEBEGIN_BUDGET_MILLISECONDS} ms, saving anyway`);
            resolve();
        }, SAVEBEGIN_BUDGET_MILLISECONDS);
    });
    event.waitUntil(Promise.race([release, budget]));

    memberLock.saveTimeout = setTimeout(() => {
        logLine(`${member.key}: the save didn't report back; locking it again`);
        endSave(member.key);
    }, SAVE_FALLBACK_MILLISECONDS);
};

/** After a save: takes the lock again (SAVEEND). If someone took the member meanwhile, the lock is lost. */
export function endSave(key: string) {
    runInQueue(async () => {
        const memberLock: MemberLock | undefined = ExtensionState.locks.get(key);
        const connection = getIBMiConnection();
        if (!memberLock || !memberLock.saving || !connection) {
            return;
        };
        clearTimeout(memberLock.saveTimeout);
        memberLock.saving = false;

        const reply = await sendRequest(connection, 'SAVEEND', memberLock.member);
        logLine(`SAVEEND ${key} -> ${reply.status} ${reply.text}`);
        if (reply.status === 'LOST') {
            memberLock.state = 'error';
            vscode.window.showWarningMessage(`${key}: ${reply.text}`);
        } else if (reply.status !== 'OK') {
            memberLock.state = 'error';
        };
        updateStatusBar();
    });
};

/** Releases every lock when VS Code closes, without waiting for replies (the heartbeat stopping covers the rest). */
export async function releaseAllLocks() {
    const connection = getIBMiConnection();
    if (!connection) {
        return;
    };
    for (const memberLock of ExtensionState.locks.values()) {
        if (memberLock.state === 'locked') {
            await sendRequest(connection, 'UNLOCK', memberLock.member, 0);
        };
    };
};

/** Makes the member's editor read only for this session (VS Code's own command, on the active editor). */
async function makeEditorReadOnly(uri: vscode.Uri) {
    try {
        await vscode.window.showTextDocument(uri, { preview: false, preserveFocus: false });
        await vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession');
    } catch (error: any) {
        logLine(`Couldn't make the editor read only: ${error?.message ?? error}`);
    };
};

/** Undoes makeEditorReadOnly. */
async function makeEditorEditable(uri: vscode.Uri) {
    try {
        await vscode.window.showTextDocument(uri, { preview: false, preserveFocus: false });
        await vscode.commands.executeCommand('workbench.action.files.resetActiveEditorReadonlyInSession');
    } catch (error: any) {
        logLine(`Couldn't make the editor editable: ${error?.message ?? error}`);
    };
};
