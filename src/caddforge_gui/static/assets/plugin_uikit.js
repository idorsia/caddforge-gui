const applyControlStyle = (el) => {
  el.style.padding = "0.5rem 0.7rem";
  el.style.border = "1px solid var(--border, #e2e8f0)";
  el.style.borderRadius = "0.6rem";
  el.style.background = "var(--input-bg, #ffffff)";
  el.style.color = "var(--ink, #0f172a)";
  return el;
};

const setGrid = (el, gap = "0.8rem") => {
  el.style.display = "grid";
  el.style.gap = gap;
  return el;
};

export const input = (type = "text", placeholder = "") => {
  const el = document.createElement("input");
  el.type = type;
  el.placeholder = placeholder;
  return applyControlStyle(el);
};

export const numberInput = (value = "") => {
  const el = input("number", "");
  if (value !== "") el.value = String(value);
  return el;
};

export const checkbox = (checked = false) => {
  const el = document.createElement("input");
  el.type = "checkbox";
  el.checked = checked;
  return el;
};

export const textarea = (placeholder = "") => {
  const el = document.createElement("textarea");
  el.placeholder = placeholder;
  el.rows = 3;
  el.style.padding = "0.6rem 0.8rem";
  el.style.border = "1px solid var(--border, #e2e8f0)";
  el.style.borderRadius = "0.6rem";
  el.style.background = "var(--input-bg, #ffffff)";
  el.style.color = "var(--ink, #0f172a)";
  return el;
};

export const select = (options = []) => {
  const el = document.createElement("select");
  applyControlStyle(el);
  options.forEach((optionMeta) => {
    const option = document.createElement("option");
    if (typeof optionMeta === "string") {
      option.value = optionMeta;
      option.textContent = optionMeta;
    } else {
      option.value = optionMeta.value;
      option.textContent = optionMeta.label;
    }
    el.appendChild(option);
  });
  return el;
};

export const formatJobOptionLabel = (job, options = {}) => {
  const { includeStarted = false, startedFallback = "—", separator = " · " } = options;
  const jobId = String(job?.job_id || "").trim();
  const status = String(job?.status || "").trim();
  const rawName = job?.job_name ?? job?.metadata?.job_name;
  const jobName = String(rawName || "").trim();

  let label = jobName ? `${jobName} — ${jobId}` : jobId;
  if (status) {
    label = `${label} (${status})`;
  }
  if (includeStarted) {
    const started = job?.started_at ? new Date(job.started_at).toLocaleString() : startedFallback;
    label = `${label}${separator}${started}`;
  }
  return label;
};

export const field = (label, el, options = {}) => {
  const { required = false, tip = "" } = options;
  const wrap = document.createElement("div");
  setGrid(wrap, "0.35rem");

  const labelEl = document.createElement("label");
  labelEl.style.display = "flex";
  labelEl.style.alignItems = "center";
  labelEl.style.gap = "0.35rem";
  labelEl.style.fontWeight = "600";
  labelEl.textContent = required ? `${label} *` : label;

  if (tip) {
    const tipEl = document.createElement("span");
    tipEl.textContent = "ⓘ";
    tipEl.title = tip;
    tipEl.style.cursor = "help";
    tipEl.style.fontWeight = "500";
    tipEl.style.color = "var(--muted, #64748b)";
    tipEl.style.fontSize = "0.85rem";
    labelEl.appendChild(tipEl);
  }

  wrap.appendChild(labelEl);
  wrap.appendChild(el);
  return wrap;
};

export const row = (items, min = 230) => {
  const wrap = document.createElement("div");
  wrap.style.display = "grid";
  wrap.style.gap = "0.9rem";
  wrap.style.gridTemplateColumns = `repeat(auto-fit, minmax(${min}px, 1fr))`;
  items.forEach((item) => wrap.appendChild(item));
  return wrap;
};

export const section = (title) => {
  const wrap = document.createElement("div");
  setGrid(wrap);
  wrap.style.border = "1px solid var(--border, #e2e8f0)";
  wrap.style.borderRadius = "0.6rem";
  wrap.style.padding = "0.9rem";
  wrap.style.background = "var(--card, #ffffff)";
  const heading = document.createElement("h3");
  heading.textContent = title;
  heading.style.margin = "0";
  wrap.appendChild(heading);
  return wrap;
};

export const sectionNote = (text) => {
  const note = document.createElement("div");
  note.textContent = text;
  note.style.color = "var(--muted, #64748b)";
  note.style.fontSize = "0.9rem";
  return note;
};

export const subsectionTitle = (text) => {
  const title = document.createElement("div");
  title.textContent = text;
  title.style.fontWeight = "600";
  title.style.color = "var(--ink, #0f172a)";
  return title;
};

export const collapsible = (title, open = false) => {
  const details = document.createElement("details");
  details.open = open;
  details.style.border = "1px solid var(--border, #e2e8f0)";
  details.style.borderRadius = "0.55rem";
  details.style.padding = "0.6rem 0.7rem";
  details.style.background = "var(--panel-soft, #f8fafc)";

  const summary = document.createElement("summary");
  summary.textContent = title;
  summary.style.fontWeight = "700";
  summary.style.cursor = "pointer";

  const body = document.createElement("div");
  setGrid(body, "0.7rem");
  body.style.marginTop = "0.7rem";

  details.appendChild(summary);
  details.appendChild(body);
  return { details, body, summary };
};

export const createFilePicker = (accept = "") => {
  const wrap = document.createElement("div");
  setGrid(wrap, "0.3rem");

  const fileInput = input("file");
  fileInput.style.display = "none";
  if (accept) {
    fileInput.accept = accept;
  }

  const rowWrap = document.createElement("div");
  rowWrap.style.display = "flex";
  rowWrap.style.alignItems = "center";
  rowWrap.style.gap = "0.45rem";

  const pickButton = document.createElement("button");
  pickButton.type = "button";
  pickButton.textContent = "Browse";
  pickButton.style.border = "1px solid var(--border, #cbd5e1)";
  pickButton.style.borderRadius = "0.5rem";
  pickButton.style.padding = "0.38rem 0.72rem";
  pickButton.style.background = "var(--input-bg, #ffffff)";
  pickButton.style.color = "var(--ink, #0f172a)";
  pickButton.style.cursor = "pointer";
  pickButton.style.fontWeight = "600";
  pickButton.style.whiteSpace = "nowrap";
  pickButton.onclick = () => fileInput.click();

  const fileName = document.createElement("span");
  fileName.textContent = "No file selected";
  fileName.style.color = "var(--muted, #64748b)";
  fileName.style.fontSize = "0.82rem";
  fileName.style.border = "1px solid var(--border, #e2e8f0)";
  fileName.style.borderRadius = "0.5rem";
  fileName.style.padding = "0.4rem 0.6rem";
  fileName.style.background = "var(--panel-soft, #f8fafc)";
  fileName.style.flex = "1";
  fileName.style.whiteSpace = "nowrap";
  fileName.style.overflow = "hidden";
  fileName.style.textOverflow = "ellipsis";
  fileInput.onchange = () => {
    fileName.textContent = fileInput.files?.[0]?.name || "No file selected";
  };

  rowWrap.appendChild(pickButton);
  rowWrap.appendChild(fileName);
  wrap.appendChild(fileInput);
  wrap.appendChild(rowWrap);
  return { wrap, fileInput, fileName };
};

export const createPathOrFileInput = (
  accept = "",
  { pathPlaceholder = "/path/on/server/file.ext" } = {}
) => {
  const wrap = document.createElement("div");
  setGrid(wrap, "0.5rem");

  const mode = select([
    { value: "upload", label: "Upload file" },
    { value: "path", label: "Use server path" },
  ]);
  mode.style.maxWidth = "13rem";

  const picker = createFilePicker(accept);
  const pathInput = input("text", pathPlaceholder);

  const pathHint = document.createElement("div");
  pathHint.textContent = "Used as-is on the backend host. No upload is performed.";
  pathHint.style.color = "var(--muted, #64748b)";
  pathHint.style.fontSize = "0.8rem";

  const pathWrap = document.createElement("div");
  setGrid(pathWrap, "0.3rem");
  pathWrap.appendChild(pathInput);
  pathWrap.appendChild(pathHint);

  const sync = () => {
    const pathMode = mode.value === "path";
    picker.wrap.style.display = pathMode ? "none" : "grid";
    pathWrap.style.display = pathMode ? "grid" : "none";
  };
  mode.onchange = sync;
  sync();

  wrap.appendChild(mode);
  wrap.appendChild(picker.wrap);
  wrap.appendChild(pathWrap);

  const getPath = () => {
    const text = (pathInput.value || "").trim();
    return text || null;
  };

  const appendToFormData = (formData, fileField, pathField) => {
    if (mode.value === "path") {
      const value = getPath();
      if (value) {
        formData.append(pathField, value);
      }
      return;
    }
    const file = picker.fileInput.files?.[0];
    if (file) {
      formData.append(fileField, file);
    }
  };

  return {
    wrap,
    modeSelect: mode,
    fileInput: picker.fileInput,
    fileName: picker.fileName,
    pathInput,
    getPath,
    isPathMode: () => mode.value === "path",
    hasSelection: () => (mode.value === "path" ? !!getPath() : !!picker.fileInput.files?.[0]),
    appendToFormData,
  };
};

export const toolHero = (title, subtitle) => {
  const hero = document.createElement("div");
  setGrid(hero, "0.35rem");
  hero.style.padding = "0.8rem 1rem";
  hero.style.background = "var(--hero-bg, linear-gradient(135deg, #f0fdfa 0%, #ecfeff 100%))";
  hero.style.border = "1px solid var(--hero-border, #bae6fd)";
  hero.style.borderRadius = "0.7rem";

  const toolTitle = document.createElement("h2");
  toolTitle.textContent = title;
  toolTitle.style.margin = "0";

  const toolSubtitle = document.createElement("div");
  toolSubtitle.textContent = subtitle;
  toolSubtitle.style.color = "var(--brand-dark, #0f766e)";
  toolSubtitle.style.fontSize = "0.92rem";

  hero.appendChild(toolTitle);
  hero.appendChild(toolSubtitle);
  return hero;
};

export const stepSection = (stepNumber, title, note = "") => {
  const panel = section(`Step ${stepNumber} - ${title}`);
  if (note) {
    panel.appendChild(sectionNote(note));
  }
  const body = document.createElement("div");
  setGrid(body, "0.8rem");
  panel.appendChild(body);
  return { panel, body };
};

export const modeSwitchSection = ({
  label = "Mode",
  tip = "",
  modes = [],
  defaultMode = "",
} = {}) => {
  const modeSelect = select(modes.map((m) => ({ value: m.value, label: m.label })));
  const modeField = field(label, modeSelect, { required: true, tip });
  const panels = new Map();
  const root = document.createElement("div");
  setGrid(root, "0.8rem");
  root.appendChild(row([modeField]));

  const addModePanel = (modeValue, panelEl) => {
    panels.set(modeValue, panelEl);
    root.appendChild(panelEl);
  };

  const setMode = (value) => {
    panels.forEach((panel, key) => {
      panel.style.display = key === value ? "grid" : "none";
    });
  };

  modeSelect.onchange = () => setMode(modeSelect.value);
  if (defaultMode) {
    modeSelect.value = defaultMode;
  }

  return {
    root,
    modeSelect,
    addModePanel,
    setMode,
    getMode: () => modeSelect.value,
  };
};

export const backendSection = () => {
  const step = stepSection(3, "Runtime / Backend", "Select where the job runs. Backends are auto-detected.");
  const backendSelect = select();
  const jobName = input("text", "optional job name");
  step.body.appendChild(
    row([
      field("Job name", jobName, {
        tip: "Optional name stored in job metadata for easier tracking/export.",
      }),
      field("Backend", backendSelect),
    ])
  );

  const slurm = {
    partition: input("text", "partition"),
    time: input("text", "01:00:00"),
    account: input("text", "account"),
    nodes: numberInput(1),
    ntasks: numberInput(1),
    cpusPerTask: numberInput(1),
    sbatchOptions: textarea("one option per line, e.g. --gres=gpu:1"),
    setupCommands: textarea("optional setup commands, one per line"),
    envPackInput: createPathOrFileInput(".tar,.tgz,.tar.gz,.zip", {
      pathPlaceholder: "/shared/path/caddforge_env.tar.gz",
    }),
    wheelhouseInput: createPathOrFileInput(".tar,.tgz,.tar.gz,.zip", {
      pathPlaceholder: "/shared/path/wheelhouse.tar.gz",
    }),
    requirementsInput: createPathOrFileInput(".txt,.in,.lock", {
      pathPlaceholder: "/shared/path/requirements.txt",
    }),
  };
  slurm.envPackFile = slurm.envPackInput;
  slurm.wheelhouseFile = slurm.wheelhouseInput;
  slurm.requirementsFile = slurm.requirementsInput;

  const slurmPanel = section("Slurm Settings");
  slurmPanel.style.borderStyle = "dashed";
  slurmPanel.style.display = "none";
  slurmPanel.appendChild(
    row([
      field("Partition", slurm.partition),
      field("Time", slurm.time),
      field("Account", slurm.account),
      field("Nodes", slurm.nodes),
      field("Ntasks", slurm.ntasks),
      field("CPUs per task", slurm.cpusPerTask),
    ])
  );
  slurmPanel.appendChild(field("Extra sbatch options", slurm.sbatchOptions));
  slurmPanel.appendChild(field("Setup commands", slurm.setupCommands));
  slurmPanel.appendChild(
    row([
      field("Env pack file", slurm.envPackFile.wrap, {
        tip: "Optional packed environment archive for Slurm jobs.",
      }),
      field("Wheelhouse bundle", slurm.wheelhouseFile.wrap, {
        tip: "Optional wheelhouse bundle (must be paired with requirements file).",
      }),
      field("Requirements file", slurm.requirementsFile.wrap, {
        tip: "Optional requirements file (must be paired with wheelhouse bundle).",
      }),
    ])
  );
  step.body.appendChild(slurmPanel);

  const setBackends = (available = [], defaultBackend = "local") => {
    backendSelect.replaceChildren();
    available.forEach((name) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      backendSelect.appendChild(option);
    });
    backendSelect.value = defaultBackend || available[0] || "local";
    slurmPanel.style.display = backendSelect.value === "slurm" ? "grid" : "none";
  };

  backendSelect.onchange = () => {
    slurmPanel.style.display = backendSelect.value === "slurm" ? "grid" : "none";
  };

  return {
    panel: step.panel,
    body: step.body,
    jobName,
    backendSelect,
    slurmPanel,
    slurm,
    setBackends,
  };
};

export const submitBar = (label = "Submit Job") => {
  const container = document.createElement("div");
  setGrid(container, "0.45rem");

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.style.padding = "0.65rem 1rem";
  button.style.border = "1px solid var(--action-border, var(--brand, #0ea5a4))";
  button.style.borderRadius = "0.6rem";
  button.style.background = "var(--action-bg, var(--brand-dark, #0f766e))";
  button.style.color = "var(--action-ink, white)";
  button.style.fontWeight = "600";
  button.style.cursor = "pointer";
  button.style.width = "fit-content";
  button.style.justifySelf = "start";
  button.style.boxShadow = "var(--action-shadow, 0 1px 2px rgba(2, 132, 199, 0.15))";

  const status = document.createElement("div");
  status.style.minHeight = "1.2rem";
  status.style.color = "var(--ink, #334155)";

  const setStatus = (message, tone = "info") => {
    status.textContent = message || "";
    if (tone === "error") {
      status.style.color = "var(--danger-dark, #b91c1c)";
    } else if (tone === "success") {
      status.style.color = "var(--brand-dark, #0f766e)";
    } else {
      status.style.color = "var(--ink, #334155)";
    }
  };

  const setBusy = (busy) => {
    button.disabled = !!busy;
    button.style.opacity = busy ? "0.75" : "1";
    button.style.cursor = busy ? "wait" : "pointer";
  };

  container.appendChild(button);
  container.appendChild(status);

  return { container, button, status, setStatus, setBusy };
};
