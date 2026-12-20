/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    listeners/listeners.ts
*/

import * as vscode from 'vscode';
import { ExtensionState } from '../ibmi-member-lock.states/state';
import { parseMemberUri } from '../ibmi-member-lock.utils/ibmi-member-lock.member-uri';
import {
    HEARTBEAT_MILLISECONDS, beginSave, endSave, reconcileLocks, runInQueue, sendHeartbeat
} from '../ibmi-member-lock.locks/ibmi-member-lock.locks';

/** Debounce for tab changes: opening a member fires several of them. */
const RECONCILE_DELAY_MILLISECONDS = 300;

export function initializeListeners(context: vscode.ExtensionContext) {

    // Tabs, not documents: VS Code keeps a document open for a while after its tab is closed,
    // so onDidCloseTextDocument would unlock late (or never)
    context.subscriptions.push(
        vscode.window.tabGroups.onDidChangeTabs(() => scheduleReconcile())
    );

    // Saving: release the lock before, take it again after
    context.subscriptions.push(
        vscode.workspace.onWillSaveTextDocument(event => {
            const member = parseMemberUri(event.document.uri);
            if (member) {
                beginSave(event, member);
            };
        }),
        vscode.workspace.onDidSaveTextDocument(document => {
            const member = parseMemberUri(document.uri);
            if (member && ExtensionState.locks.get(member.key)?.saving) {
                endSave(member.key);
            };
        })
    );

    // Heartbeat: keeps the locks; also notices reconnections and retries the lock manager
    ExtensionState.heartbeatInterval = setInterval(() => {
        runInQueue(async () => {
            await sendHeartbeat();
            await reconcileLocks();
        });
    }, HEARTBEAT_MILLISECONDS);

    // Members already open when the extension starts
    scheduleReconcile();
};

/** Brings the locks in line with the tabs shortly (debounced), e.g. after the lock manager was started. */
export function scheduleReconcile() {
    if (ExtensionState.reconcileTimeout) {
        clearTimeout(ExtensionState.reconcileTimeout);
    };
    ExtensionState.reconcileTimeout = setTimeout(() => {
        ExtensionState.reconcileTimeout = undefined;
        runInQueue(reconcileLocks);
    }, RECONCILE_DELAY_MILLISECONDS);
};
