export type Theme = 'light' | 'dark';

/** Keep an explicit preference; default new and storage-restricted sessions to dark. */
export function initialTheme(): Theme {
    try {
        return localStorage.getItem('caddforge-theme') === 'light' ? 'light' : 'dark';
    }
    catch {
        return 'dark';
    }
}

export function viewerBackgroundColor(theme: Theme): number {
    return theme === 'dark' ? 0x142027 : 0xf5f7f9;
}

export function applyViewerTheme(plugin: any, theme: Theme): void {
    plugin.canvas3d?.setProps({ renderer: { backgroundColor: viewerBackgroundColor(theme) } });
}

/** Viewer.create decodes a CSS color string; Canvas3D.setProps takes a numeric Color. */
export function createMolecularViewer(molstar: any, element: HTMLElement, theme: Theme): Promise<any> {
    return molstar.Viewer.create(element, {
        layoutIsExpanded: false,
        layoutShowControls: false,
        layoutShowSequence: false,
        layoutShowLog: false,
        layoutShowRemoteState: false,
        collapseLeftPanel: true,
        viewportBackgroundColor: `#${viewerBackgroundColor(theme).toString(16).padStart(6, '0')}`,
    });
}
