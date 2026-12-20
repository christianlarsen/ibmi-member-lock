/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    commands/register-commands.ts
*/

import * as vscode from 'vscode';
import { ExtensionState } from '../ibmi-member-lock.states/state';
import { getIBMiConnection, MinimalIBMiConnection } from '../ibmi-member-lock.ibmi/ibmi-member-lock.ibmi-integration';
import { getLockManagerLibrary } from '../ibmi-member-lock.ibmi/ibmi-member-lock.lock-manager';
import {
    getLockManagerStatus, installLockManager, isValidLibraryName, startLockManager, stopLockManager
} from '../ibmi-member-lock.ibmi/ibmi-member-lock.lock-manager-setup';
import { runInQueue } from '../ibmi-member-lock.locks/ibmi-member-lock.locks';
import { scheduleReconcile } from '../ibmi-member-lock.listeners/listeners';
import { logLine, showLog } from '../ibmi-member-lock.utils/ibmi-member-lock.log';

export function registerCommands(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.commands.registerCommand('ibmi-member-lock.show-log', () => showLog()),
        vscode.commands.registerCommand('ibmi-member-lock.install', () => installCommand()),
        vscode.commands.registerCommand('ibmi-member-lock.start', () => startCommand()),
        vscode.commands.registerCommand('ibmi-member-lock.stop', () => stopCommand())
    );
};

/**
 * Install (or update) the lock manager on the connected IBM i: asks for the library, confirms,
 * creates what's missing, compiles and starts it. Done once per IBM i, by someone with the
 * authority to create the library and its objects.
 */
async function installCommand() {
    const connection = requireConnection();
    if (!connection) {
        return;
    };

    const answer = await vscode.window.showInputBox({
        title: 'IBM i Member Lock: Install the lock manager',
        prompt: 'Library for the lock manager\'s objects (created if it doesn\'t exist). Use a library of its own, not one with the sources to lock.',
        value: getLockManagerLibrary(),
        validateInput: value => isValidLibraryName(value.trim()) ? undefined : 'Not a valid library name'
    });
    if (!answer) {
        return;
    };
    const library = answer.trim().toUpperCase();

    const confirm = await vscode.window.showWarningMessage(
        `Install the lock manager in library ${library}?`,
        {
            modal: true,
            detail:
                `Creates the library if it doesn't exist, the data queues LOCKREQ and LOCKRSP, the table MBRLOCKS ` +
                `and the program LOCKMGR (with its source in ${library}/QCLSRC), and starts the LOCKMGR job ` +
                `under your user profile. A lock manager already running in that library is stopped and updated.`
        },
        'Install'
    );
    if (confirm !== 'Install') {
        return;
    };

    await runSetupStep('Installing the lock manager', async report => {
        await installLockManager(connection, library, report);
        await useLibrary(library);
        vscode.window.showInformationMessage(`IBM i Member Lock: the lock manager is installed and running in ${library}.`);
    });
};

/** Start the lock manager of the library in the settings. */
async function startCommand() {
    const connection = requireConnection();
    if (!connection) {
        return;
    };
    const library = getLockManagerLibrary();

    await runSetupStep('Starting the lock manager', async report => {
        report(`Checking ${library}`);
        const status = await getLockManagerStatus(connection, library);
        if (status === 'running') {
            vscode.window.showInformationMessage(`IBM i Member Lock: the lock manager is already running in ${library}.`);
            return;
        };
        if (status === 'not-installed') {
            // Not awaited: the request queue mustn't wait for the user
            vscode.window.showWarningMessage(
                `IBM i Member Lock: the lock manager isn't installed in library ${library}.`, 'Install'
            ).then(choice => {
                if (choice === 'Install') {
                    vscode.commands.executeCommand('ibmi-member-lock.install');
                };
            });
            return;
        };
        report('Submitting the LOCKMGR job');
        await startLockManager(connection, library);
        vscode.window.showInformationMessage(`IBM i Member Lock: the lock manager is running in ${library}.`);
    });
};

/** Stop the lock manager: every lock it holds is released, for every user. */
async function stopCommand() {
    const connection = requireConnection();
    if (!connection) {
        return;
    };
    const library = getLockManagerLibrary();

    const confirm = await vscode.window.showWarningMessage(
        `Stop the lock manager in library ${library}?`,
        { modal: true, detail: 'Every lock it holds is released, for every user, until it\'s started again.' },
        'Stop'
    );
    if (confirm !== 'Stop') {
        return;
    };

    await runSetupStep('Stopping the lock manager', async report => {
        report('Waiting for LOCKMGR to end');
        await stopLockManager(connection, library);
        vscode.window.showInformationMessage(`IBM i Member Lock: the lock manager in ${library} has ended.`);
    });
};

/**
 * Runs an install/start/stop with a progress notification, in the request queue (so no lock
 * request runs meanwhile). Errors are shown and logged. Afterwards the lock manager's state is
 * checked again and the open members are locked if it's running.
 */
async function runSetupStep(title: string, work: (report: (step: string) => void) => Promise<void>) {
    await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `IBM i Member Lock: ${title}` },
        progress => runInQueue(async () => {
            try {
                await work(step => {
                    progress.report({ message: step });
                    logLine(`${title}: ${step}`);
                });
            } catch (error: any) {
                const message = String(error?.message ?? error);
                logLine(`${title} failed: ${message}`);
                vscode.window.showErrorMessage(`IBM i Member Lock: ${title.toLowerCase()} failed. ${message}`, 'Show Log').then(choice => {
                    if (choice === 'Show Log') {
                        showLog();
                    };
                });
            } finally {
                ExtensionState.lockManagerStatus = undefined;
                ExtensionState.lockManagerNotified = false;
            };
        })
    );
    scheduleReconcile();
};

/** The library just installed becomes the one in the settings (user settings). */
async function useLibrary(library: string) {
    if (getLockManagerLibrary() !== library) {
        await vscode.workspace.getConfiguration('ibmi-member-lock').update('library', library, vscode.ConfigurationTarget.Global);
        logLine(`Setting ibmi-member-lock.library set to ${library}`);
    };
};

function requireConnection(): MinimalIBMiConnection | undefined {
    const connection = getIBMiConnection();
    if (!connection) {
        vscode.window.showWarningMessage('IBM i Member Lock: connect to an IBM i with Code for IBM i first.');
    };
    return connection;
};
