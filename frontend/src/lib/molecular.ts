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

/** Parse a bounded, explicitly bonded PSF/XTC preview using the shipped engine. */
export async function loadTrajectoryPreview(plugin: any, molstar: any, topologyText: string, coordinates: Uint8Array, atoms: number, frames: number): Promise<any> {
    if (atoms < 1 || frames < 1 || frames > 500 || atoms * frames * 12 > 64 * 1024 * 1024)
        throw new Error('Trajectory preview exceeds the supported budget.');
    const topRaw = await plugin.builders.data.rawData({data: topologyText, label: 'Exact preview topology'});
    const topology = await plugin.dataFormats.get('psf').parse(plugin, topRaw);
    const coordsRaw = await plugin.builders.data.rawData({data: coordinates, label: 'Sampled trajectory'});
    const coords = await plugin.dataFormats.get('xtc').parse(plugin, coordsRaw);
    const coordinateData = coords.obj.data;
    if (coordinateData.frames.length !== frames || coordinateData.frames.some((f: any) => f.elementCount !== atoms))
        throw new Error('Preview atom/frame counts do not match its provenance.');
    // XTC represents absence of a periodic box as zero vectors. Do not create
    // a singular crystal-symmetry transform for nonperiodic aligned previews.
    for (const frame of coordinateData.frames) {
        if (frame.cell && Array.from(frame.cell.size as ArrayLike<number>).every(value => value === 0))
            frame.cell = undefined;
    }
    const trajectory = await plugin.state.data.build().toRoot().apply(
        molstar.lib.plugin.StateTransforms.Model.TrajectoryFromModelAndCoordinates,
        {modelRef: topology.topology.ref, coordinatesRef: coords.ref},
        {dependsOn: [topology.topology.ref, coords.ref]}
    ).commit({revertOnError: true});
    // Mol* 5.11 filters PSF bonds by instantaneous distance by default. A preview
    // carries authoritative connectivity, so retain every declared pair on every
    // frame. Keep this pinned-engine adaptation here and exercise the real bundle.
    const parsed = trajectory.obj.data;
    for (let index = 0; index < frames; index++) {
        const frameModel = await parsed.getFrameAtIndex(index);
        const bonds = frameModel._dynamicPropertyData?.index_pair_bonds;
        if (!bonds) throw new Error('The bundled viewer did not preserve explicit topology bonds.');
        bonds.maxDistance = Number.POSITIVE_INFINITY;
        bonds.cacheable = false;
    }
    const model = await plugin.builders.structure.createModel(trajectory, {modelIndex: 0});
    const structure = await plugin.builders.structure.createStructure(model, {name: 'model', params: {}});
    await plugin.builders.structure.representation.applyPreset(structure, 'auto');
    return model;
}

/** Update the existing model so playback preserves representations and camera. */
export async function setTrajectoryFrame(plugin: any, model: any, index: number): Promise<void> {
    await plugin.state.data.build().to(model).update({modelIndex: index}).commit();
}

/** Show recorded reference (grey) and candidate (blue) without changing coordinates. */
export async function representAlignment(plugin: any, sources: any[], hydrogens: boolean): Promise<void> {
    for (let index = 0; index < sources.length; index++) {
        const component = await plugin.builders.structure.tryCreateComponentStatic(sources[index], 'all');
        if (component) await plugin.builders.structure.representation.addRepresentation(component, {
            type: 'ball-and-stick', color: 'uniform',
            colorParams: {value: index === sources.length - 1 ? 0x4eb8db : 0xaaaaaa},
            typeParams: {ignoreHydrogens: !hydrogens},
        });
    }
}
