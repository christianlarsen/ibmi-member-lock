/*
    Christian Larsen, 2026
    "IBM i Member Lock"
    ibmi-member-lock.member-uri.ts
*/

import * as vscode from 'vscode';

/** A source member opened for editing, as named in its Code for i URI. */
export interface MemberRef {
    /** LIB/FILE(MBR), used as the key of the lock. */
    key: string;
    library: string;
    file: string;
    member: string;
    uri: vscode.Uri;
};

/**
 * Reads a Code for i member URI: member:/LIB/FILE/MBR.EXT (an ASP may come first).
 * Returns undefined for any other URI, and for members opened read only (?readonly=true),
 * which aren't locked.
 */
export function parseMemberUri(uri: vscode.Uri): MemberRef | undefined {
    if (uri.scheme !== 'member') {
        return undefined;
    };
    if (new URLSearchParams(uri.query).get('readonly') === 'true') {
        return undefined;
    };

    const parts = uri.path.split('/').filter(part => part.length > 0);
    if (parts.length < 3) {
        return undefined;
    };
    const [library, file, memberAndExtension] = parts.slice(-3).map(part => part.toUpperCase());
    const dot = memberAndExtension.lastIndexOf('.');
    const member = dot > 0 ? memberAndExtension.substring(0, dot) : memberAndExtension;

    return { key: `${library}/${file}(${member})`, library, file, member, uri };
};

/** The members open in editor tabs, one entry per member even if it's open in several tabs. */
export function getOpenMembers(): Map<string, MemberRef> {
    const openMembers = new Map<string, MemberRef>();
    for (const group of vscode.window.tabGroups.all) {
        for (const tab of group.tabs) {
            if (tab.input instanceof vscode.TabInputText) {
                const memberRef = parseMemberUri(tab.input.uri);
                if (memberRef && !openMembers.has(memberRef.key)) {
                    openMembers.set(memberRef.key, memberRef);
                };
            };
        };
    };
    return openMembers;
};
