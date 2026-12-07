import type {TimeSeries} from './types';

/** Shared XY geometry; coordinates and segments have no tool-specific meaning. */
export const SERIES_BOUNDS = {width: 760, height: 320, left: 100, right: 725, top: 35, bottom: 245};
export const SERIES_COLORS = ['#49c6b2', '#ae93e8', '#efb75d'];
export type PlotPosition = {x: number; y: number};
export type SeriesPoint = PlotPosition & {sample: TimeSeries['points'][number]; color: string};
export type SeriesGeometry = {
    points: SeriesPoint[];
    paths: {points: string; color: string}[];
    bands: {points: string; color: string}[];
    minX: number; maxX: number; minY: number; maxY: number;
    multipleSegments: boolean;
};

export function seriesGeometry(samples: TimeSeries['points'], intervals?:TimeSeries['confidence_interval'], traces?: number[]): SeriesGeometry | null {
    const finite = samples.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (!finite.length) return null;
    const xs = finite.map(p => p[0]), ys = [...finite.map(p => p[1]), ...(intervals||[]).flatMap(p=>p||[]).filter(Number.isFinite)];
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const fraction = (v: number, min: number, max: number) => min === max ? .5
        : Number.isFinite(max - min) ? (v - min) / (max - min)
        : (v / 2 - min / 2) / (max / 2 - min / 2);
    const paths: SeriesGeometry['paths'] = [], points: SeriesPoint[] = [];
    let previousSegment: number | undefined;
    for (const [index, sample] of finite.entries()) {
        if (previousSegment !== sample[2]) {
            paths.push({points: '', color: SERIES_COLORS[(traces?.[index] ?? paths.length) % SERIES_COLORS.length]});
            previousSegment = sample[2];
        }
        const path = paths[paths.length - 1];
        const point = {
            sample, color: path.color,
            x: SERIES_BOUNDS.left + fraction(sample[0], minX, maxX) * (SERIES_BOUNDS.right - SERIES_BOUNDS.left),
            y: SERIES_BOUNDS.bottom - fraction(sample[1], minY, maxY) * (SERIES_BOUNDS.bottom - SERIES_BOUNDS.top),
        };
        points.push(point);
        path.points += `${point.x},${point.y} `;
    }
    const bands: SeriesGeometry['bands']=[];
    let upper:string[]=[], lower:string[]=[], bandSegment:number|undefined, color='';
    const flush=()=>{if(upper.length)bands.push({points:[...upper,...lower.reverse()].join(' '),color});upper=[];lower=[];};
    points.forEach(point=>{
        const interval=intervals?.[samples.indexOf(point.sample)];
        if(!interval||point.sample[2]!==bandSegment){flush();bandSegment=point.sample[2];color=point.color;}
        if(interval){
            const y=(v:number)=>SERIES_BOUNDS.bottom-fraction(v,minY,maxY)*(SERIES_BOUNDS.bottom-SERIES_BOUNDS.top);
            upper.push(`${point.x},${y(interval[1])}`);lower.push(`${point.x},${y(interval[0])}`);
        }
    });flush();
    return {points, paths, bands, minX, maxX, minY, maxY, multipleSegments: new Set(finite.map(p => p[2])).size > 1};
}

/** Use the SVG's real transform, including preserveAspectRatio letterboxing. */
export function clientToSeriesPosition(svg: Pick<SVGSVGElement, 'getScreenCTM'>, clientX: number, clientY: number): PlotPosition | null {
    try {
        const inverse = svg.getScreenCTM()?.inverse();
        if (!inverse) return null;
        const x = inverse.a * clientX + inverse.c * clientY + inverse.e;
        const y = inverse.b * clientX + inverse.d * clientY + inverse.f;
        return Number.isFinite(x) && Number.isFinite(y) ? {x, y} : null;
    } catch {
        // Detached, hidden or singular SVGs cannot be inspected until laid out.
        return null;
    }
}

/** Scan every preview sample, not just sparse markers; first-in-order wins ties. */
export function nearestSeriesPoint(geometry: SeriesGeometry, position: PlotPosition | null): number | null {
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return null;
    const {left, right, top, bottom} = SERIES_BOUNDS, epsilon = 1e-6;
    if (position.x < left - epsilon || position.x > right + epsilon || position.y < top - epsilon || position.y > bottom + epsilon) return null;
    let nearest: number | null = null, distance = Infinity;
    geometry.points.forEach((point, index) => {
        const candidate = (point.x - position.x) ** 2 + (point.y - position.y) ** 2;
        if (candidate < distance) { distance = candidate; nearest = index; }
    });
    return nearest;
}

export function seriesKeyboardIndex(key: string, current: number | null, count: number): number | null {
    if (!count) return null;
    switch (key) {
        case 'ArrowRight': return current === null ? 0 : Math.min(count - 1, current + 1);
        case 'ArrowLeft': return current === null ? count - 1 : Math.max(0, current - 1);
        case 'Home': return 0;
        case 'End': return count - 1;
        default: return null;
    }
}

/** String conversion preserves the supplied numeric value without display rounding. */
export function seriesPointDetails(series: TimeSeries, point: SeriesPoint, multipleSegments: boolean): string[] {
    const value = (name: string, number: number, unit: string) => `${name}: ${String(number)}${unit ? ` ${unit}` : ''}`;
    const interval=series.confidence_interval?.[series.points.indexOf(point.sample)];
    return [value(series.x_label, point.sample[0], series.x_unit), value(series.y_label, point.sample[1], series.y_unit),
        ...(interval?[`Recorded interval: ${String(interval[0])} – ${String(interval[1])}${series.y_unit?` ${series.y_unit}`:''}`]:[]),
        ...(multipleSegments ? [`Segment ${point.sample[2] + 1}`] : [])];
}

/** Position an HTML tooltip near its marker, clamped inside its container. */
export function seriesTooltipPosition(anchor: PlotPosition, container: {width: number; height: number}, tooltip: {width: number; height: number}): {left: number; top: number} {
    const gap = 12, inset = 4;
    const clamp = (value: number, size: number, limit: number) => Math.max(inset, Math.min(value, limit - size - inset));
    const left = anchor.x + gap + tooltip.width <= container.width - inset ? anchor.x + gap : anchor.x - gap - tooltip.width;
    return {left: clamp(left, tooltip.width, container.width), top: clamp(anchor.y - tooltip.height - gap, tooltip.height, container.height)};
}
