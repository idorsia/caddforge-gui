// Mol* is loaded from the pinned local production bundle, which exposes its public lib.
const sceneTransforms = new WeakMap<object, any>();

/** One coordinate-preserving structure lets Mol* focus find residues across source files. */
export async function combineSceneStructures(plugin: any, molstar: any, sources: any[]): Promise<any> {
    if (sources.length === 1)
        return sources[0];
    if (!sources.length)
        throw new Error('The pose scene contains no structures.');
    let transform = sceneTransforms.get(molstar);
    if (!transform) {
        const { PluginStateObject: SO, PluginStateTransform } = molstar.lib.plugin;
        const { Structure } = molstar.lib.structure;
        transform = PluginStateTransform.BuiltIn({
            name: 'caddforge-pose-scene',
            display: { name: 'Recorded pose and matched receptor' },
            from: SO.Root,
            to: SO.Molecule.Structure,
        })({
            apply({ dependencies }: { dependencies: Record<string, any> }) {
                const builder = Structure.Builder();
                for (const source of Object.values(dependencies)) {
                    // Copy units rather than converting to PDB: retain SDF bond orders,
                    // model identities, coordinates and each unit's original operator.
                    for (const unit of source.data.units)
                        builder.copyUnit(unit);
                }
                return new SO.Molecule.Structure(builder.getStructure(), { label: 'Recorded pose and matched receptor' });
            },
        });
        sceneTransforms.set(molstar, transform);
    }
    const scene = await plugin.state.data.build().toRoot().apply(transform, {}, {
        dependsOn: sources.map(source => source.ref),
    }).commit({ revertOnError: true });
    return plugin.builders.structure.insertStructureProperties(scene);
}

/** Parse the original model without assembly expansion, alignment or default visuals. */
export async function parseSceneStructure(plugin: any, data: string, format: string): Promise<any> {
    const raw = await plugin.builders.data.rawData({ data });
    const trajectory = await plugin.builders.structure.parseTrajectory(raw, format);
    const model = await plugin.builders.structure.createModel(trajectory, { modelIndex: 0 });
    const properties = await plugin.builders.structure.insertModelProperties(model);
    const structure = await plugin.builders.structure.createStructure(properties, { name: 'model', params: {} });
    return plugin.builders.structure.insertStructureProperties(structure);
}
