/*
	Christian Larsen, 2026
	"IBM i Member Lock"
	extension.ts
*/

import * as vscode from 'vscode';
import { ExtensionState } from './ibmi-member-lock.states/state';
import { ensureCodeForIBMi } from './ibmi-member-lock.ibmi/ibmi-member-lock.ibmi-integration';
import { initializeListeners } from './ibmi-member-lock.listeners/listeners';
import { releaseAllLocks } from './ibmi-member-lock.locks/ibmi-member-lock.locks';
import { initializeLog, logLine } from './ibmi-member-lock.utils/ibmi-member-lock.log';
import { registerCommands } from './ibmi-member-lock.commands/register-commands';
import { initializeStatusBar } from './ibmi-member-lock.utils/ibmi-member-lock.status-bar';

// Activate extension
export async function activate(context: vscode.ExtensionContext) {

	ExtensionState.context = context;
	ExtensionState.sessionId = newSessionId();

	initializeLog(context);
	initializeStatusBar(context);

	// Show Log, and Install / Start / Stop the lock manager on the IBM i
	registerCommands(context);

	if (!await ensureCodeForIBMi()) {
		vscode.window.showErrorMessage('IBM i Member Lock needs the Code for IBM i extension.');
		return;
	};
	logLine(`Started. Session ${ExtensionState.sessionId}`);

	initializeListeners(context);
};

export async function deactivate() {
	ExtensionState.clearTimers();
	await releaseAllLocks();
};

/** 16 random letters and digits: one session per VS Code window. */
function newSessionId(): string {
	const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
	let sessionId = '';
	for (let i = 0; i < 16; i++) {
		sessionId += characters[Math.floor(Math.random() * characters.length)];
	};
	return sessionId;
};
