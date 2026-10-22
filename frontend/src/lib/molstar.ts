import { withBase } from './api';
let library: Promise<any> | null = null;
export function loadMolstar(): Promise<any> {
    const win = window as unknown as {
        molstar?: any;
    };
    if (win.molstar?.Viewer)
        return Promise.resolve(win.molstar);
    if (library)
        return library;
    library = new Promise((resolve, reject) => {
        let style = document.querySelector<HTMLLinkElement>('link[data-caddforge-molstar]');
        if (!style) {
            style = document.createElement('link');
            style.rel = 'stylesheet';
            style.href = withBase('/static/vendor/molstar/molstar.css');
            style.dataset.caddforgeMolstar = 'true';
            document.head.appendChild(style);
        }
        const script = document.createElement('script');
        script.src = withBase('/static/vendor/molstar/molstar.js');
        script.onload = () => win.molstar?.Viewer ? resolve(win.molstar) : reject(new Error('Molecular viewer did not initialize'));
        script.onerror = () => { script.remove(); library = null; reject(new Error('Unable to load the bundled molecular viewer')); };
        document.head.appendChild(script);
    });
    return library;
}
