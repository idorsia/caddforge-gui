import type { ConfigData, Port, Schema } from './types';
export function resolveSchema(schema: Schema, root: Schema): Schema {
    if (schema.$ref) {
        const parts = schema.$ref.replace(/^#\//, '').split('/').map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'));
        let target: unknown = root;
        for (const part of parts)
            target = (target as Record<string, unknown>)?.[part];
        if (target)
            return { ...resolveSchema(target as Schema, root), ...Object.fromEntries(Object.entries(schema).filter(([k]) => k !== '$ref')) };
    }
    if (schema.allOf?.length) {
        return schema.allOf.reduce((current, next) => { const resolved = resolveSchema(next, root); return { ...current, ...resolved, properties: { ...current.properties, ...resolved.properties }, required: [...(current.required || []), ...(resolved.required || [])] }; }, { ...schema, allOf: undefined });
    }
    return schema;
}
export function variants(schema: Schema, root: Schema): Schema[] { const s = resolveSchema(schema, root); return (s.anyOf || s.oneOf || []).map(v => resolveSchema(v, root)).filter(v => v.type !== 'null'); }
export function concrete(schema: Schema, root: Schema, value?: unknown): Schema {
    const s = resolveSchema(schema, root), choices = variants(s, root);
    if (!choices.length)
        return s;
    const kind = Array.isArray(value) ? 'array' : typeof value;
    const selected = choices.find(v => v.type === kind || (kind === 'number' && v.type === 'integer')) || choices[0];
    return { ...s, ...selected, anyOf: undefined, oneOf: undefined, description: s.description || selected.description, title: s.title || selected.title };
}
export function schemaDefault(schema: Schema, root: Schema): unknown {
    const s = concrete(schema, root);
    if (s.default !== undefined)
        return structuredClone(s.default);
    if (s.const !== undefined)
        return s.const;
    if (s.type === 'object')
        return Object.fromEntries(Object.entries(s.properties || {}).filter(([, v]) => v.default !== undefined).map(([k, v]) => [k, schemaDefault(v, root)]));
    if (s.type === 'array')
        return [];
    if (s.type === 'boolean')
        return false;
    if (s.type === 'integer' || s.type === 'number')
        return s.minimum ?? 0;
    return '';
}
const titleCase = (name: string) => name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const generatedTitle = (name: string) => name.replace(/_/g, ' ').toLowerCase()
    .replace(/(^|[^\p{L}])(\p{L})/gu, (_, prefix, letter) => prefix + letter.toUpperCase());
// Match original field-name tokens, never case-fold unit symbols: mM and mm differ.
const UNIT_SYMBOLS: ReadonlyMap<string, string> = new Map(Object.entries({
    fs: 'fs', ps: 'ps', ns: 'ns', us: 'us', 'µs': 'µs', 'μs': 'μs', ms: 'ms', s: 's',
    pm: 'pm', nm: 'nm', um: 'um', 'µm': 'µm', 'μm': 'μm', mm: 'mm', cm: 'cm', m: 'm',
    kj: 'kJ', kJ: 'kJ', kcal: 'kcal', mol: 'mol',
    K: 'K', M: 'M', mM: 'mM', uM: 'uM', 'µM': 'µM', 'μM': 'μM', nM: 'nM', pM: 'pM',
    Pa: 'Pa', kPa: 'kPa', MPa: 'MPa', Da: 'Da', kDa: 'kDa',
    bar: 'bar', rad: 'rad', deg: 'deg', Å: 'Å', eV: 'eV',
    Hz: 'Hz', kHz: 'kHz', MHz: 'MHz', GHz: 'GHz',
}));
export const humanize = (name: string) => name.replace(/_/g, ' ').split(/(\s+)/)
    .map(token => UNIT_SYMBOLS.get(token) ?? titleCase(token)).join('');
/** Repair generated schema titles using the original tokens; retain authored labels. */
export function fieldLabel(name: string, title?: string): string {
    return !title || title === titleCase(name) || title === generatedTitle(name) ? humanize(name) : title;
}
/** One-based source SDF indices are identities, never array offsets in UI state. */
export function configYaml(value: unknown, indent = 0): string {
    const prefix = ' '.repeat(indent);
    if (value === null)
        return 'null';
    if (Array.isArray(value))
        return value.length ? value.map(item => `${prefix}- ${typeof item === 'object' && item !== null ? '\n' + configYaml(item, indent + 2) : configYaml(item)}`).join('\n') : '[]';
    if (typeof value === 'object' && value !== null)
        return !Object.keys(value).length ? '{}' : Object.entries(value).filter(([, v]) => v !== undefined).map(([key, v]) => `${prefix}${JSON.stringify(key)}:${typeof v === 'object' && v !== null && Object.keys(v).length ? '\n' + configYaml(v, indent + 2) : ' ' + configYaml(v)}`).join('\n');
    return JSON.stringify(value) ?? 'null';
}

/** Conditions affect presentation only; do not mutate or discard draft values. */
export function fieldGroupVisible(group: {show_when?: Record<string, unknown>}, config: Record<string, unknown>): boolean {
    return Object.entries(group.show_when || {}).every(([key, value]) => (config[key] ?? null) === value);
}

/** Replace a selected artifact and its verified companions as one draft change. */
export function inputPatch(key: string, value: unknown, port: Port | undefined, current: ConfigData,
    defaults: ConfigData, resolved?: ConfigData): ConfigData {
    const provider = port?.previous_job;
    const patch: ConfigData = {[key]: value};
    if (!provider) return patch;
    // Switching away from a job must not reuse its checksum, selections or evidence.
    const linked = Array.isArray(current.__gui_source_job_ids) && current.__gui_source_job_ids.length > 0;
    if (!resolved && (!linked || current[key] === value)) return patch;
    for (const field of provider.linked_fields) {
        patch[field] = resolved && Object.hasOwn(resolved, field) ? resolved[field] : defaults[field];
    }
    patch.__gui_source_job_ids = resolved?.__gui_source_job_ids ?? [];
    return patch;
}
