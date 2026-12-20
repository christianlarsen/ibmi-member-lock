/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    ibmi-member-lock.log.ts
*/

import * as vscode from 'vscode';

let outputChannel: vscode.OutputChannel | undefined;

/** Creates the "IBM i Member Lock" output channel. */
export function initializeLog(context: vscode.ExtensionContext) {
    outputChannel = vscode.window.createOutputChannel('IBM i Member Lock');
    context.subscriptions.push(outputChannel);
};

/** Writes a line, with the time, to the output channel. */
export function logLine(text: string) {
    outputChannel?.appendLine(`${new Date().toLocaleTimeString()} ${text}`);
};

/** Shows the output channel. */
export function showLog() {
    outputChannel?.show();
};
