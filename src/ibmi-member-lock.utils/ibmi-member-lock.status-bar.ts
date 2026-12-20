/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    ibmi-member-lock.status-bar.ts
*/

import * as vscode from 'vscode';
import { ExtensionState } from '../ibmi-member-lock.states/state';
import { logLine } from './ibmi-member-lock.log';

let statusBarItem: vscode.StatusBarItem | undefined;
let lastSummary = '';

/** Creates the status bar item. Clicking it shows the log. */
export function initializeStatusBar(context: vscode.ExtensionContext) {
    statusBarItem = vscode.window.createStatusBarItem('ibmi-member-lock.status', vscode.StatusBarAlignment.Left, 50);
    statusBarItem.name = 'IBM i Member Lock';
    statusBarItem.command = 'ibmi-member-lock.show-log';
    context.subscriptions.push(statusBarItem);
};

/**
 * Shows the members open for editing, one icon per state: lock = locked for us,
 * eye = read only (someone else has it), warning = not locked (lock manager not answering).
 * Hidden when no member is open. Each change is also written to the log.
 */
export function updateStatusBar() {
    if (!statusBarItem) {
        return;
    };
    const memberLocks = [...ExtensionState.locks.values()];
    const locked = memberLocks.filter(memberLock => memberLock.state === 'locked').length;
    const readOnly = memberLocks.filter(memberLock => memberLock.state === 'denied').length;
    const notLocked = memberLocks.filter(memberLock => memberLock.state === 'error').length;

    const summary = `${locked} locked, ${readOnly} read only, ${notLocked} not locked`;
    if (summary !== lastSummary) {
        lastSummary = summary;
        logLine(`Status: ${summary}`);
    };

    if (memberLocks.length === 0) {
        statusBarItem.hide();
        return;
    };

    const parts: string[] = [];
    if (locked > 0) {
        parts.push(`$(lock) ${locked}`);
    };
    if (readOnly > 0) {
        parts.push(`$(eye) ${readOnly}`);
    };
    if (notLocked > 0) {
        parts.push(`$(warning) ${notLocked}`);
    };
    statusBarItem.text = parts.join('  ');
    statusBarItem.tooltip = memberLocks.map(memberLock => {
        switch (memberLock.state) {
            case 'locked': return `${memberLock.member.key}: locked`;
            case 'denied': return `${memberLock.member.key}: read only (locked by someone else)`;
            default: return `${memberLock.member.key}: not locked (lock manager not answering)`;
        };
    }).join('\n');
    statusBarItem.show();
};
