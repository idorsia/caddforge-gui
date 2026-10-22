/** Version 2 host-owned tool and analysis contracts. */
export type ConfigData = Record<string, unknown>;
export type Schema = {
    type?: string | string[];
    title?: string;
    description?: string;
    format?: string;
    default?: unknown;
    enum?: unknown[];
    const?: unknown;
    required?: string[];
    properties?: Record<string, Schema>;
    items?: Schema;
    prefixItems?: Schema[];
    additionalProperties?: boolean | Schema;
    anyOf?: Schema[];
    oneOf?: Schema[];
    allOf?: Schema[];
    $ref?: string;
    $defs?: Record<string, Schema>;
    minimum?: number;
    maximum?: number;
    exclusiveMinimum?: number;
    exclusiveMaximum?: number;
};
export type FieldError = {
    loc: Array<string | number>;
    msg: string;
    type?: string;
};
export type ToolCard = {
    tool_id: string;
    title: string;
    category: string;
    description: string;
    icon: string;
    contract_version: number;
};
export type EditorSpec = {
    id: string;
    title: string;
    module: string;
    export: string;
    config_fields: string[];
};
export type Port = {
    name: string;
    kind: string;
    config_field: string;
    required: boolean;
    description?: string;
    runtime_selector?: string;
};
export type ToolDescriptor = ToolCard & {
    schema: Schema;
    defaults: ConfigData;
    groups: Array<{
        title: string;
        fields: string[];
        step: string;
        description: string;
        advanced: boolean;
        show_when?: ConfigData;
    }>;
    inputs: Port[];
    outputs: Array<{
        name: string;
        kind: string;
        result_path_key: string;
    }>;
    compute_fields: string[];
    managed_fields: string[];
    backends: string[];
    editors: EditorSpec[];
    results: Array<{
        kind: string;
        title: string;
        path_key?: string;
    }>;
};
export type Backends = {
    available: string[];
    default: string;
    details: Record<string, {
        available: boolean;
        reason?: string;
    }>;
};
export type SceneResource = {
    url: string;
    format: string;
    name: string;
    artifact_id: string;
    source_record_index?: number;
};
export type ResultRow = Record<string, unknown> & {
    pose_id?: string;
    ligand?: string;
    ligand_id?: string;
    pose_rank?: number;
    scene?: {
        ligand?: SceneResource;
        receptor?: SceneResource;
        complex?: SceneResource;
    };
    scene_error?: string;
};
export type TimeSeries = {group?: string; label: string; x_label: string; x_unit: string; y_label: string; y_unit: string; points: [number, number, number][]; csv: string};
export type TrajectoryPreview = {label: string; topology: string; coordinates: string; atom_count: number; coordinate_bytes: number; frames: {source_frame: number; time_ns: number; segment: number}[]};
export type Analysis = {
    series?: TimeSeries[];
    trajectories?: TrajectoryPreview[];
    actions?: {id: string; title: string; target_tool_id: string}[];
    related_analyses?: {job_id: string; title: string; status: string}[];
    related_analyses_total?: number;
    source_job_ids?: string[];
    kind: string;
    metrics: ConfigData;
    warnings: string[];
    items: ResultRow[];
    columns: Array<{
        key: string;
        label: string;
        type: string;
        unit?: string;
        ascending?: boolean;
    }>;
    total: number;
    limit: number;
    offset: number;
    network?: {
        nodes: Array<{
            id: string;
            smiles: string;
            charge: number;
        }>;
        edges: Array<{
            id: string;
            source: string;
            target: string;
            kind: string;
            result_label?:string;result_status?:string;
            scores: Record<string, unknown>;
        }>;
    };
    images?: Array<{
        url: string;
        label: string;
    }>;
};
