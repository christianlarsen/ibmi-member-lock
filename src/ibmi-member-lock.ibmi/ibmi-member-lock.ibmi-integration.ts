/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    ibmi-member-lock.ibmi-integration.ts
*/

import * as vscode from 'vscode';

/**
 * Isolated from the rest of the extension on purpose: this is the only file that knows about the
 * Code for i extension's API, which its own docs say may change between releases.
 *
 * Deliberately NOT typed against `@halcyontech/vscode-ibmi-types` (as in dspf-edit): its types pull in
 * transitive type dependencies that aren't installed. A minimal structural interface covers only
 * what's actually called here.
 */

const CODE_FOR_IBMI_EXTENSION_ID = 'halcyontechltd.code-for-ibmi';

/** The slice of Code for i's `IBMi` connection this extension actually calls. */
export interface MinimalIBMiConnection {
    runSQL(statements: string | string[], options?: { bindings?: (string | number | null)[] }): Promise<Record<string, string | number | null>[]>;
    /** The user profile the connection signed on with. */
    currentUser: string;
};

/** The slice of Code for i's exported API this extension actually calls. */
interface MinimalCodeForIBMi {
    instance: {
        getConnection(): MinimalIBMiConnection | undefined;
    };
};

/**
 * Activates Code for i if it isn't yet, so its connection can be read.
 * Returns false when the extension isn't installed.
 */
export async function ensureCodeForIBMi(): Promise<boolean> {
    const codeForIBMi = vscode.extensions.getExtension<MinimalCodeForIBMi>(CODE_FOR_IBMI_EXTENSION_ID);
    if (!codeForIBMi) {
        return false;
    };
    if (!codeForIBMi.isActive) {
        await codeForIBMi.activate();
    };
    return true;
};

/**
 * Gets the active IBM i connection from the Code for i extension, if installed and connected.
 * Returns undefined rather than throwing: callers decide how to surface "no connection" to the user.
 */
export function getIBMiConnection(): MinimalIBMiConnection | undefined {
    try {
        const codeForIBMi = vscode.extensions.getExtension<MinimalCodeForIBMi>(CODE_FOR_IBMI_EXTENSION_ID);
        return codeForIBMi?.exports?.instance?.getConnection() || undefined;
    } catch {
        return undefined;
    };
};
