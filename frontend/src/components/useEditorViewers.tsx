import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MolecularViewer, type StructurePreview } from './MolecularViewer';

type Panel = { id: number; target: HTMLElement; preview: StructurePreview };

/** Editors place DOM nodes. The Workbench owns the React tree and the lifetime of Mol*. */
export function useEditorViewers(host: React.RefObject<HTMLElement>) {
    const [panels, setPanels] = useState<Panel[]>([]);
    const nextId = useRef(0);
    const createStructureViewer = useCallback((preview: StructurePreview) => {
        if (!preview.structures?.length || preview.structures.some(item => !item.mmcif?.trim()))
            throw new Error('A molecular preview requires mmCIF coordinates for each view.');
        const target = document.createElement('div');
        target.className = 'editor-viewer';
        target.setAttribute('role', 'region');
        target.setAttribute('aria-label', preview.title);
        const id = ++nextId.current;
        // Mount only if the editor inserted the element into its own host.
        queueMicrotask(() => {
            if (host.current?.contains(target))
                setPanels(current => [...current, { id, target, preview }]);
        });
        return target;
    }, [host]);

    useEffect(() => {
        const owner = host.current;
        if (!owner || !panels.length) return;
        // Closing or replacing a panel must release its GPU context even if the
        // rest of the editor stays mounted. React disposes portals on navigation.
        const prune = () => {
            if (panels.some(panel => !owner.contains(panel.target)))
                setPanels(current => current.filter(panel => owner.contains(panel.target)));
        };
        const observer = new MutationObserver(prune);
        observer.observe(owner, { childList: true, subtree: true });
        prune();
        return () => observer.disconnect();
    }, [host, panels]);

    const viewers = panels.map(({ id, target, preview }) =>
        createPortal(<MolecularViewer preview={preview}/>, target, String(id)));
    return { createStructureViewer, viewers };
}
