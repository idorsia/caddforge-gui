/** Version 2 host-owned tool and analysis contracts. */
export type ConfigData = Record<string, unknown>;
export type Schema = {
    "x-enum-labels"?: Record<string, string>;
    "x-advanced"?: boolean;
    "x-caddforge-resource"?: {role: string; host_source: string};
    "x-help"?: string;
    "x-widget"?: "checkbox";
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
    placement?: 'inputs';
    id: string;
    title: string;
    module: string;
    export: string;
    config_fields: string[];
};
export type PreviousJobInput = {
    endpoint: string;
    label: string;
    search_hint: string;
    linked_fields: string[];
};
export type Port = {
    name: string;
    kind: string;
    config_field: string;
    required: boolean;
    description?: string;
    runtime_selector?: string;
    previous_job?: PreviousJobInput | false;
};
export type ToolDescriptor = ToolCard & {
    orchestration_schema?: Schema;
    setup_warnings?: { title: string; message: string }[];
    preparations?: PreparationSpec[];
    settings?: {config_field:string;title:string;managed_fields:string[]}[];
    schema: Schema;
    defaults: ConfigData;
    input_choices?: Array<{id: string; title: string; alternatives: Array<{title:string; fields:string[]; description:string}>}>;
    terminal_diagnostics?: boolean;
    resumable?: boolean;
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
export type PreparationSpec = {id:string;title:string;tool_id:string;target_field:string;available:boolean;reason?:string;provider_input_field?:string;provider?:ToolDescriptor};
export type PreparationState = Record<string,{enabled:boolean;config:ConfigData;compute?:ConfigData|null}>;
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
    alignment_id?: string;
    pose_id?: string;
    ligand?: string;
    ligand_id?: string;
    pose_rank?: number;
    scene?: {
        candidate?: SceneResource;
        reference?: SceneResource;
        ligand?: SceneResource;
        receptor?: SceneResource;
        complex?: SceneResource;
    };
    scene_error?: string;
};
export type TimeSeries = {group?: string; overlay?: string; trace_names?: string[]; trace_by_point?: number[]; label: string; x_label: string; x_unit: string; y_label: string; y_unit: string; points: [number, number, number][]; confidence_interval?: ([number,number] | null)[]; csv: string};
export type TrajectoryPreview = {label: string; topology: string; coordinates: string; atom_count: number; coordinate_bytes: number; frames: {source_frame: number; time_ns: number; segment: number}[]};
export type MatrixPreview = {label:string;rows:string[];columns:string[];values:(number|null)[][];csv:string;row_offset?:number;column_offset?:number;total_rows?:number;total_columns?:number;adjacent_states?:boolean};
export type Analysis = {
    matrices?: MatrixPreview[];
    downloads?: {label:string; url:string; name:string}[];
    comparison?: {label:string; csv:string; points:{label:string; x:number; y:number; error:number|null; reference:boolean}[]};
    structures?: {url:string;format:string;name:string;label:string}[];
    primary_job_id?: string;
    diagnostic_only?: boolean;
    views?: string[]; view_id?: string;
    groups?: {id:string;label:string}[]; group_id?: string; groups_total?: number; group_offset?: number;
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
        directed?: boolean;
        edge_uncertainty?: string;
        nodes: Array<{
            id: string;
            smiles: string;
            charge: number;
            depiction_url?: string;
            layout_x?: number | null;
            layout_y?: number | null;
            experimental_dg?: number | null;
            reference?: boolean;
            label?: string;
        }>;
        edges: Array<{
            id: string;
            source: string;
            target: string;
            kind: string;
            uncertainty?:number | null;
            result_label?:string;result_status?:string;
            quality?: string;
            diagnostic_group?: string;
            scores: Record<string, unknown>;
        }>;
    };
    images?: Array<{
        url: string;
        label: string;
    }>;
};
